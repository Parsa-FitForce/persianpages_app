resource "aws_sns_topic" "monitoring_alerts" {
  count = var.alarm_sns_topic_arn == "" ? 1 : 0

  name = "${local.name_prefix}-alerts"
}

locals {
  monitoring_alarm_topic_arn = var.alarm_sns_topic_arn != "" ? var.alarm_sns_topic_arn : aws_sns_topic.monitoring_alerts[0].arn
  monitoring_alarm_actions   = [local.monitoring_alarm_topic_arn]
}

resource "aws_cloudwatch_log_metric_filter" "readiness_failures" {
  name           = "${local.name_prefix}-readiness-failures"
  log_group_name = aws_cloudwatch_log_group.ecs.name
  pattern        = "\"Readiness check failed\""

  metric_transformation {
    name      = "ReadinessFailures"
    namespace = "PersianPages/Runtime"
    value     = "1"
  }
}

resource "aws_cloudwatch_log_metric_filter" "metadata_failures" {
  name           = "${local.name_prefix}-metadata-failures"
  log_group_name = aws_cloudwatch_log_group.ecs.name
  pattern        = "\"Metadata generation failed\""

  metric_transformation {
    name      = "MetadataFailures"
    namespace = "PersianPages/Runtime"
    value     = "1"
  }
}

resource "aws_cloudwatch_log_metric_filter" "sitemap_failures" {
  name           = "${local.name_prefix}-sitemap-failures"
  log_group_name = aws_cloudwatch_log_group.ecs.name
  pattern        = "\"sitemap generation failed\""

  metric_transformation {
    name      = "SitemapFailures"
    namespace = "PersianPages/Runtime"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "readiness_failures" {
  alarm_name          = "${local.name_prefix}-readiness-failures"
  alarm_description   = "Database readiness checks are failing."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  metric_name         = "ReadinessFailures"
  namespace           = "PersianPages/Runtime"
  period              = 60
  statistic           = "Sum"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.monitoring_alarm_actions
  ok_actions          = local.monitoring_alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "metadata_failures" {
  alarm_name          = "${local.name_prefix}-metadata-failures"
  alarm_description   = "Crawler metadata generation is returning retryable failures."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  metric_name         = "MetadataFailures"
  namespace           = "PersianPages/Runtime"
  period              = 60
  statistic           = "Sum"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.monitoring_alarm_actions
  ok_actions          = local.monitoring_alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "sitemap_failures" {
  alarm_name          = "${local.name_prefix}-sitemap-failures"
  alarm_description   = "A dynamic sitemap could not be generated safely."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  metric_name         = "SitemapFailures"
  namespace           = "PersianPages/Runtime"
  period              = 60
  statistic           = "Sum"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.monitoring_alarm_actions
  ok_actions          = local.monitoring_alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "api_unhealthy_hosts" {
  alarm_name          = "${local.name_prefix}-api-unhealthy-hosts"
  alarm_description   = "The PersianPages API has an unhealthy load-balancer target."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 2
  metric_name         = "UnHealthyHostCount"
  namespace           = "AWS/ApplicationELB"
  period              = 60
  statistic           = "Maximum"
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = local.monitoring_alarm_actions
  ok_actions          = local.monitoring_alarm_actions

  dimensions = {
    LoadBalancer = aws_lb.api.arn_suffix
    TargetGroup  = aws_lb_target_group.api.arn_suffix
  }
}

resource "aws_cloudwatch_metric_alarm" "api_target_5xx" {
  alarm_name          = "${local.name_prefix}-api-target-5xx"
  alarm_description   = "The PersianPages API returned a target 5xx response."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  metric_name         = "HTTPCode_Target_5XX_Count"
  namespace           = "AWS/ApplicationELB"
  period              = 60
  statistic           = "Sum"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.monitoring_alarm_actions
  ok_actions          = local.monitoring_alarm_actions

  dimensions = {
    LoadBalancer = aws_lb.api.arn_suffix
    TargetGroup  = aws_lb_target_group.api.arn_suffix
  }
}

resource "aws_cloudwatch_metric_alarm" "cloudfront_5xx_rate" {
  alarm_name          = "${local.name_prefix}-cloudfront-5xx-rate"
  alarm_description   = "CloudFront 5xx responses exceeded five percent."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  metric_name         = "5xxErrorRate"
  namespace           = "AWS/CloudFront"
  period              = 300
  statistic           = "Average"
  threshold           = 5
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.monitoring_alarm_actions
  ok_actions          = local.monitoring_alarm_actions

  dimensions = {
    DistributionId = aws_cloudfront_distribution.frontend.id
    Region         = "Global"
  }
}

output "monitoring_alarm_names" {
  description = "CloudWatch alarms protecting PersianPages rendering and data readiness."
  value = [
    aws_cloudwatch_metric_alarm.readiness_failures.alarm_name,
    aws_cloudwatch_metric_alarm.metadata_failures.alarm_name,
    aws_cloudwatch_metric_alarm.sitemap_failures.alarm_name,
    aws_cloudwatch_metric_alarm.api_unhealthy_hosts.alarm_name,
    aws_cloudwatch_metric_alarm.api_target_5xx.alarm_name,
    aws_cloudwatch_metric_alarm.cloudfront_5xx_rate.alarm_name,
  ]
}

output "monitoring_alarm_topic_arn" {
  description = "SNS topic receiving PersianPages production alarm and recovery notifications."
  value       = local.monitoring_alarm_topic_arn
}
