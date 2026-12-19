resource "aws_db_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.private[*].id
}
resource "aws_db_instance" "main" {
  identifier                  = local.name
  db_name                     = "billkart"
  engine                      = "postgres"
  engine_version              = "17"
  instance_class              = local.prod ? "db.t4g.medium" : "db.t4g.small"
  allocated_storage           = 30
  max_allocated_storage       = 150
  storage_type                = "gp3"
  storage_encrypted           = true
  username                    = "bk_bootstrap"
  manage_master_user_password = true
  publicly_accessible         = false
  vpc_security_group_ids      = [aws_security_group.tier["data"].id]
  db_subnet_group_name        = aws_db_subnet_group.main.name
  multi_az                    = local.prod
  backup_retention_period     = local.prod ? 30 : 7
  backup_window               = "20:00-21:00"
  copy_tags_to_snapshot       = true
  deletion_protection         = true
  skip_final_snapshot         = false
  final_snapshot_identifier   = "${local.name}-final"
  auto_minor_version_upgrade  = true
}
resource "aws_elasticache_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.private[*].id
}
resource "aws_elasticache_replication_group" "main" {
  replication_group_id       = local.name
  description                = "BillKart private cache and live events"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = local.prod ? "cache.t4g.small" : "cache.t4g.micro"
  num_cache_clusters         = local.nodes
  automatic_failover_enabled = local.prod
  multi_az_enabled           = local.prod
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  transit_encryption_mode    = "required"
  user_group_ids             = [var.redis_user_group]
  subnet_group_name          = aws_elasticache_subnet_group.main.name
  security_group_ids         = [aws_security_group.tier["data"].id]
}
resource "aws_secretsmanager_secret" "runtime" {
  name                    = "${local.name}/api"
  recovery_window_in_days = 30
}
resource "aws_ecr_repository" "api" {
  name                 = local.name
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
}
resource "aws_cloudwatch_log_group" "api" {
  name              = "/ecs/${local.name}"
  retention_in_days = 30
}
resource "aws_sns_topic" "alerts" {
  name = "${local.name}-alerts"
}
resource "aws_cloudwatch_metric_alarm" "health" {
  for_each = {
    unhealthy = { namespace = "AWS/ApplicationELB", metric = "UnHealthyHostCount", stat = "Maximum", threshold = 1, comparison = "GreaterThanOrEqualToThreshold", dimensions = { LoadBalancer = aws_lb.api.arn_suffix, TargetGroup = aws_lb_target_group.api.arn_suffix } }
    errors    = { namespace = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", stat = "Sum", threshold = 5, comparison = "GreaterThanOrEqualToThreshold", dimensions = { LoadBalancer = aws_lb.api.arn_suffix, TargetGroup = aws_lb_target_group.api.arn_suffix } }
    disk      = { namespace = "AWS/RDS", metric = "FreeStorageSpace", stat = "Minimum", threshold = 5368709120, comparison = "LessThanThreshold", dimensions = { DBInstanceIdentifier = aws_db_instance.main.identifier } }
    evictions = { namespace = "AWS/ElastiCache", metric = "Evictions", stat = "Sum", threshold = 1, comparison = "GreaterThanOrEqualToThreshold", dimensions = { CacheClusterId = "${local.name}-001" } }
  }
  alarm_name          = "${local.name}-${each.key}"
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  dimensions          = each.value.dimensions
  statistic           = each.value.stat
  comparison_operator = each.value.comparison
  threshold           = each.value.threshold
  period              = 300
  evaluation_periods  = 2
  treat_missing_data  = each.key == "unhealthy" && var.image_digest != null ? "breaching" : "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
output "notification_topic" { value = aws_sns_topic.alerts.arn }
output "repository" { value = aws_ecr_repository.api.repository_url }
output "runtime_secret" { value = aws_secretsmanager_secret.runtime.arn }
