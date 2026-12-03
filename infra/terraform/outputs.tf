output "app_url" {
  description = "Public HTTPS URL of the chatbot."
  value       = "https://${aws_cloudfront_distribution.app.domain_name}"
}

output "ecr_repository_url" {
  value = aws_ecr_repository.app.repository_url
}

output "admin_api_key_secret_arn" {
  description = "Read the admin key with: aws secretsmanager get-secret-value --secret-id <arn>"
  value       = aws_secretsmanager_secret.admin_api_key.arn
}

output "github_actions_variables" {
  description = "Set these as repository variables in GitHub (Settings > Secrets and variables > Actions > Variables)."
  value = {
    AWS_REGION          = var.region
    AWS_DEPLOY_ROLE_ARN = aws_iam_role.github_deploy.arn
    ECR_REPOSITORY      = aws_ecr_repository.app.name
    ECS_CLUSTER         = aws_ecs_cluster.main.name
    ECS_SERVICE         = aws_ecs_service.app.name
    ECS_TASK_FAMILY     = aws_ecs_task_definition.app.family
    ECS_CONTAINER_NAME  = local.container_name
  }
}
