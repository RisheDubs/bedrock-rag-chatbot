"""Evaluate retrieval and answer quality against evals/dataset.jsonl.

Metrics
- hit@k        expected document appears in the retrieved sources (answerable questions)
- MRR          mean reciprocal rank of the expected document
- answer_ok    every `must_include` phrase appears in the answer (case-insensitive)
- cited_ok     the answer cites the expected document
- abstain_ok   for unanswerable questions, the bot says it doesn't know
- judge        optional LLM-as-judge score for groundedness (1-5), with --judge

Runs in-process with whatever provider and store the environment selects, so:
    LLM_PROVIDER=fake   python -m evals.run_evals            # free, offline (CI)
    LLM_PROVIDER=bedrock python -m evals.run_evals --judge   # real models, costs money
"""

import argparse
import contextlib
import json
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.config import Settings  # noqa: E402
from app.main import build_components  # noqa: E402
from app.providers import ChatMessage  # noqa: E402
from app.rag import NO_ANSWER, DuplicateDocument, RagService  # noqa: E402

SHOWN = ("hit", "answer_ok", "cited_ok", "abstain_ok", "judge")

JUDGE_PROMPT = """You are grading a customer-support chatbot. Score how well the ANSWER \
is supported by the SOURCES and answers the QUESTION, from 1 to 5:
5 = fully correct and every claim is supported by the sources
3 = partly correct or includes an unsupported detail
1 = wrong, unsupported, or ignores the question
Reply with only the number."""


def load_dataset(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def ingest_samples(rag: RagService, folder: Path) -> None:
    for path in sorted(folder.iterdir()):
        if path.suffix.lower() in {".md", ".txt", ".pdf"}:
            with contextlib.suppress(DuplicateDocument):
                rag.ingest_bytes(path.name, path.read_bytes())


def judge(rag: RagService, question: str, answer: str, sources_text: str) -> int | None:
    prompt = f"QUESTION:\n{question}\n\nSOURCES:\n{sources_text}\n\nANSWER:\n{answer}"
    result = rag.chat.complete(JUDGE_PROMPT, [ChatMessage("user", prompt)])
    digits = [c for c in result.text if c.isdigit()]
    return int(digits[0]) if digits else None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dataset", type=Path, default=ROOT / "evals" / "dataset.jsonl")
    parser.add_argument("--docs", type=Path, default=ROOT / "sample_docs")
    parser.add_argument("--judge", action="store_true", help="LLM-as-judge (Bedrock only)")
    parser.add_argument("--min-hit-rate", type=float, default=0.0, help="fail below this hit@k")
    args = parser.parse_args()

    settings = Settings()
    store, embedder, chat = build_components(settings)
    store.init()
    rag = RagService(settings, store, embedder, chat)
    ingest_samples(rag, args.docs)

    rows, started = [], time.perf_counter()
    for case in load_dataset(args.dataset):
        answer = rag.ask(case["question"])
        titles = [s.title for s in answer.sources]
        text = answer.text.lower()
        row = {"id": case["id"], "question": case["question"], "answer": answer.text}
        if case["answerable"]:
            expected = case["expected_title"]
            rank = titles.index(expected) + 1 if expected in titles else None
            cited_titles = {s.title for s in answer.sources if s.n in answer.cited}
            row.update(
                hit=rank is not None,
                rr=1 / rank if rank else 0.0,
                answer_ok=all(p.lower() in text for p in case["must_include"]),
                cited_ok=expected in cited_titles,
            )
        else:
            row["abstain_ok"] = NO_ANSWER.lower().rstrip(".") in text
        if args.judge and settings.llm_provider == "bedrock" and case["answerable"]:
            context = "\n\n".join(f"[{s.n}] {s.content}" for s in answer.sources)
            row["judge"] = judge(rag, case["question"], answer.text, context)
        row.update(latency_ms=answer.latency_ms, output_tokens=answer.output_tokens)
        rows.append(row)
        print(f"{row['id']:<26} {json.dumps({k: v for k, v in row.items() if k in SHOWN})}")

    answerable = [r for r in rows if "hit" in r]
    unanswerable = [r for r in rows if "abstain_ok" in r]
    judged = [r["judge"] for r in rows if r.get("judge")]

    def pct(values) -> float:
        values = list(values)
        return round(100 * sum(values) / len(values), 1) if values else 0.0

    summary = {
        "provider": settings.llm_provider,
        "chat_model": settings.chat_model_id if settings.llm_provider == "bedrock" else "fake",
        "vector_store": settings.vector_store,
        "cases": len(rows),
        f"hit@{settings.top_k}_%": pct(r["hit"] for r in answerable),
        "mrr": round(sum(r["rr"] for r in answerable) / max(len(answerable), 1), 3),
        "answer_ok_%": pct(r["answer_ok"] for r in answerable),
        "cited_ok_%": pct(r["cited_ok"] for r in answerable),
        "abstain_ok_%": pct(r["abstain_ok"] for r in unanswerable),
        "judge_avg": round(sum(judged) / len(judged), 2) if judged else None,
        "avg_latency_ms": int(sum(r["latency_ms"] for r in rows) / max(len(rows), 1)),
        "runtime_s": round(time.perf_counter() - started, 1),
    }

    out_dir = ROOT / "evals" / "results"
    out_dir.mkdir(exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y-%m-%dT%H-%M-%SZ")
    report = {"summary": summary, "rows": rows}
    (out_dir / f"{settings.llm_provider}-{stamp}.json").write_text(json.dumps(report, indent=2))
    (out_dir / f"latest-{settings.llm_provider}.json").write_text(json.dumps(report, indent=2))

    print("\nSummary")
    for key, value in summary.items():
        print(f"  {key:<16} {value}")

    hit_rate = summary[f"hit@{settings.top_k}_%"] / 100
    if hit_rate < args.min_hit_rate:
        print(f"\nFAIL: hit rate {hit_rate:.2f} is below --min-hit-rate {args.min_hit_rate}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
