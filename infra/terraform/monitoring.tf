# Alarms for the things that actually break a chatbot: errors, slowness, no healthy tasks.

resource "aws_sns_topic" "alarms" {
  name = "${local.name}-alarms"
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

resource "aws_cloudwatch_metric_alarm" "target_5xx" {
  alarm_name          = "${local.name}-5xx"
  alarm_description   = "The app returned 5xx responses"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_Target_5XX_Count"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 5
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  dimensions          = { LoadBalancer = aws_lb.main.arn_suffix }
  alarm_actions       = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_metric_alarm" "unhealthy" {
  alarm_name          = "${local.name}-no-healthy-tasks"
  alarm_description   = "No healthy app tasks behind the load balancer"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HealthyHostCount"
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 3
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  dimensions = {
    LoadBalancer = aws_lb.main.arn_suffix
    TargetGroup  = aws_lb_target_group.app.arn_suffix
  }
  alarm_actions = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_metric_alarm" "latency" {
  alarm_name          = "${local.name}-slow-responses"
  alarm_description   = "p90 response time above 20 seconds"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  extended_statistic  = "p90"
  period              = 300
  evaluation_periods  = 2
  threshold           = 20
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  dimensions          = { LoadBalancer = aws_lb.main.arn_suffix }
  alarm_actions       = [aws_sns_topic.alarms.arn]
}

# Token usage straight from the app's JSON logs.
resource "aws_cloudwatch_log_metric_filter" "output_tokens" {
  name           = "${local.name}-output-tokens"
  log_group_name = aws_cloudwatch_log_group.app.name
  pattern        = "{ $.message = \"answered question\" }"

  metric_transformation {
    name      = "OutputTokens"
    namespace = "DocuChat"
    value     = "$.output_tokens"
    unit      = "Count"
  }
}

resource "aws_cloudwatch_log_metric_filter" "input_tokens" {
  name           = "${local.name}-input-tokens"
  log_group_name = aws_cloudwatch_log_group.app.name
  pattern        = "{ $.message = \"answered question\" }"

  metric_transformation {
    name      = "InputTokens"
    namespace = "DocuChat"
    value     = "$.input_tokens"
    unit      = "Count"
  }
}
