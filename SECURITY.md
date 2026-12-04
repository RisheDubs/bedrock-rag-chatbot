# Security

## Found a problem?

Please don't open a public issue. Use the **Report a vulnerability** button on the repo's Security tab to send me a private report, and I'll get back to you within a few days.

## How I thought about it

DocuChat is a public chatbot sitting on a small knowledge base that only I can change. So the things I'm protecting are my AWS account (and my bill), the admin key, the documents themselves, and keeping the demo up.

I went through the attacks I'd expect against something like this, one at a time, and wrote a test for each defence that actually performs the attack. They're all in `tests/test_security.py`.

### Running up my AWS bill

This was the one I worried about most. Every question costs money, so a script hammering the chat could get expensive fast. I added several limits:

- Each IP gets 20 questions a minute.
- There's a hard daily cap on Claude calls (2,000 by default). It works like a circuit breaker, so if something goes wrong overnight, the bill can't run away.
- The chat history a browser sends back is capped at 6,000 characters. Before that, someone could have sent a huge fake conversation with every request and made me pay to process it.
- If the search finds nothing relevant, Claude isn't called at all.

### Getting around the rate limit

My first version read the visitor's IP from the start of the `X-Forwarded-For` header. Anyone can set that header, so a script could send a different fake IP with every request and never hit the limit.

Now the app only trusts the entries my own CloudFront and load balancer add, which are counted from the right-hand end of the header (`TRUSTED_PROXY_HOPS`). Anything the client wrote is ignored, and the web server itself trusts no proxy headers.

### Guessing the admin key

Uploads and deletes need the admin key. It's a 40-character random value stored in Secrets Manager, and I compare it in constant time. After 10 wrong guesses from one IP in 15 minutes, that IP is locked out, even if it then sends the right key, and every failure is logged.

### Huge uploads and nasty PDFs

Uploads used to be read into memory before I checked their size. Now the app looks at the declared size first and refuses anything too big before reading a single byte: 64 KB for chat requests, 10 MB for uploads. Requests that won't declare a size are refused too.

PDFs are limited to 300 pages, encrypted PDFs are rejected, and no document can produce more than 1,500 chunks, which also caps what I spend on embeddings. The server handles at most 64 requests at once and turns the rest away rather than falling over.

### Prompt injection

Someone could write a question, or slip text into a document, designed to make Claude ignore its instructions or invent a source. I escape both the question and the document text, so neither can close a source block or fake a new one. The prompt also tells Claude to treat the documents as reference material, not instructions.

More importantly, Claude here has no tools, no access to anything, and no secrets in its context. The worst a successful injection can do is change the wording of one answer. Citations are also checked against the passages I actually sent.

### Injected scripts and clickjacking

Every answer, title and filename is shown as plain text, never as HTML, so nothing in a document can run as code in someone's browser. On top of that, a strict Content Security Policy only allows my own scripts, the two pinned libraries from jsDelivr, and the exact inline scripts on my pages, identified by their hashes.

The site can't be embedded in someone else's page, browsers are told to always use HTTPS, and the server no longer announces what software it runs.

### Forged requests (CSRF)

Changing the knowledge base requires a custom `X-Admin-Key` header. A malicious site can't make a visitor's browser send that header, because there's no CORS policy that would allow it.

### SQL injection and path tricks

Every database query is parameterized, so user input is never pasted into SQL. Uploaded filenames are cut down to the bare name (`../../etc/passwd` becomes `passwd`), and files are never saved to disk under their uploaded name anyway.

### Going around CloudFront

The load balancer only accepts traffic from CloudFront's IP ranges, and only when it carries a secret header that CloudFront adds. Calling the load balancer directly gets a 403.

### Stolen credentials

There are no long-lived AWS keys anywhere. At runtime the app uses its ECS task role. GitHub Actions deploys through OIDC, and AWS only trusts it for the `main` branch of this repo. The database password and the admin key live in Secrets Manager.

### Tampering with the running container

The app runs as a non-root user on a read-only filesystem, with every Linux capability dropped. ECR scans each image when it's pushed, and image tags can't be overwritten.

### Vulnerable dependencies

`pip-audit` checks every pinned Python package against known vulnerabilities on every push, and the build fails if it finds one. Dependabot opens weekly pull requests to keep Python packages, GitHub Actions, the Docker base image and the Terraform providers up to date.

### Data in transit and at rest

Visitors connect over HTTPS. The app talks to the database over TLS, the database storage is encrypted, and it sits in private subnets that can't be reached from the internet.

## Settings you can change

All of these are environment variables, defined in `app/config.py`:

`RATE_LIMIT_PER_MINUTE`, `MAX_CHAT_CALLS_PER_DAY`, `MAX_HISTORY_CHARS`, `MAX_QUESTION_CHARS`, `MAX_JSON_BODY_KB`, `MAX_UPLOAD_MB`, `MAX_PDF_PAGES`, `MAX_CHUNKS_PER_DOCUMENT`, `ADMIN_FAILURES_PER_15MIN`, `TRUSTED_PROXY_HOPS`, `DOCS_ENABLED`.

In Terraform: `enable_waf`, `waf_requests_per_5min` and `max_chat_calls_per_day`.

## What I'd still do for a real client

- **Turn on the WAF.** The rate limit and daily cap are counted per container, so they're not shared if I ever run more than one. The optional AWS WAF (`enable_waf = true`, about US$8–10 a month) applies a rate limit across everything and blocks known bad IPs and common exploit payloads before they reach the app. I'd also set an AWS Budgets alert on Bedrock spend.
- **Self-host the front-end libraries.** three.js and Lenis load from jsDelivr at pinned versions. Hosting them myself would let me remove the last third-party script source from the CSP.
- **Replace the shared admin key with real logins.** One shared key is fine for a demo. For a client I'd use proper sign-in (for example Amazon Cognito) with an audit log of who changed what.
- **Hide the API explorer.** `/docs` is public because it's useful for a portfolio. Setting `DOCS_ENABLED=false` hides it.
