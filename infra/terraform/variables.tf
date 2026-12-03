variable "project" {
  description = "Name prefix for every resource."
  type        = string
  default     = "docuchat"
}

variable "region" {
  description = "AWS region. Bedrock must offer the chat and embedding models here."
  type        = string
  default     = "ap-southeast-2"
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "image_tag" {
  description = "Image tag for the first deployment. Later deploys come from GitHub Actions."
  type        = string
  default     = "bootstrap"
}

variable "desired_count" {
  description = "Number of app tasks. Set to 0 to pause the app (the database keeps running)."
  type        = number
  default     = 1
}

variable "task_cpu" {
  type    = number
  default = 512
}

variable "task_memory" {
  type    = number
  default = 1024
}

variable "chat_model_id" {
  type    = string
  default = "anthropic.claude-opus-5-5"
}

variable "fallback_model_id" {
  description = "Model used only when the chat model declines a request. Empty string disables it."
  type        = string
  default     = "anthropic.claude-opus-4-8"
}

variable "chat_effort" {
  type    = string
  default = "low"
}

variable "embed_model_id" {
  type    = string
  default = "amazon.titan-embed-text-v2:0"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_deletion_protection" {
  description = "Turn on for a real client deployment."
  type        = bool
  default     = false
}

variable "rate_limit_per_minute" {
  type    = number
  default = 20
}

variable "log_retention_days" {
  type    = number
  default = 14
}

variable "github_repository" {
  description = "owner/repo allowed to deploy through GitHub Actions OIDC, e.g. RisheDubs/bedrock-rag-chatbot."
  type        = string
}

variable "create_github_oidc_provider" {
  description = "Set false if this AWS account already has the GitHub OIDC provider."
  type        = bool
  default     = true
}

variable "alarm_email" {
  description = "Email for CloudWatch alarms. Empty string skips the SNS subscription."
  type        = string
  default     = ""
}
