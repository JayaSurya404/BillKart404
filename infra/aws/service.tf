resource "aws_lb" "api" {
  name                       = local.name
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.tier["edge"].id]
  subnets                    = aws_subnet.public[*].id
  idle_timeout               = 120
  drop_invalid_header_fields = true
  enable_deletion_protection = local.prod
  depends_on                 = [aws_internet_gateway.main]
}
resource "aws_lb_target_group" "api" {
  name                 = local.name
  target_type          = "ip"
  port                 = 8000
  protocol             = "HTTP"
  vpc_id               = aws_vpc.main.id
  deregistration_delay = 60
  health_check {
    path                = "/health/ready"
    matcher             = "200"
    interval            = 20
    timeout             = 6
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}
resource "aws_lb_listener" "tls" {
  load_balancer_arn = aws_lb.api.arn
  port              = 443
  protocol          = "HTTPS"
  certificate_arn   = var.certificate_arn
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      status_code  = "404"
    }
  }
}
resource "aws_lb_listener_rule" "api" {
  listener_arn = aws_lb_listener.tls.arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.api.arn
  }
  condition {
    path_pattern { values = ["/v1/*", "/health/ready", "/health/live"] }
  }
}
resource "aws_ecs_cluster" "api" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}
resource "aws_iam_role" "execution" {
  name = "${local.name}-execution"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole",
    Condition = { StringEquals = { "aws:SourceAccount" = var.account_id } }
  }] })
}
resource "aws_iam_role_policy" "execution" {
  role = aws_iam_role.execution.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = aws_secretsmanager_secret.runtime.arn },
    { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
    { Effect = "Allow", Action = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"], Resource = aws_ecr_repository.api.arn },
    { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.api.arn}:*" }
  ] })
}
locals {
  runtime = {
    ENVIRONMENT   = var.environment
    WEB_ORIGIN    = var.web_origin
    POSTGRES_HOST = aws_db_instance.main.address
    POSTGRES_PORT = "5432"
    REDIS_HOST    = aws_elasticache_replication_group.main.primary_endpoint_address
    REDIS_PORT    = "6379"
    REDIS_USER    = var.redis_username
  }
  credentials = ["IDENTITY_PASSWORD", "GATEWAY_PASSWORD", "REDIS_PASSWORD", "SHOP_KEY", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"]
}
resource "aws_ecs_task_definition" "api" {
  count                    = var.image_digest == null ? 0 : 1
  family                   = local.name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.execution.arn
  skip_destroy             = true
  container_definitions = jsonencode([{
    name            = "api", essential = true, image = "${aws_ecr_repository.api.repository_url}@${var.image_digest}",
    user            = "10001:10001", readonlyRootFilesystem = true,
    linuxParameters = { capabilities = { drop = ["ALL"] } },
    portMappings    = [{ containerPort = 8000, protocol = "tcp" }],
    environment     = [for name, value in local.runtime : { name = name, value = value }],
    secrets         = [for name in local.credentials : { name = name, valueFrom = "${aws_secretsmanager_secret.runtime.arn}:${name}::" }],
    logConfiguration = { logDriver = "awslogs", options = {
      awslogs-group = aws_cloudwatch_log_group.api.name, awslogs-region = var.region, awslogs-stream-prefix = "api"
    } }
  }])
}
resource "aws_ecs_service" "api" {
  count                              = var.image_digest == null ? 0 : 1
  name                               = local.name
  cluster                            = aws_ecs_cluster.api.id
  task_definition                    = aws_ecs_task_definition.api[0].arn
  desired_count                      = local.nodes
  launch_type                        = "FARGATE"
  platform_version                   = "1.4.0"
  health_check_grace_period_seconds  = 75
  wait_for_steady_state              = true
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    assign_public_ip = false
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.tier["api"].id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.api.arn
    container_name   = "api"
    container_port   = 8000
  }
  # Subsequent digest promotions use the protected deployment workflow.
  lifecycle {
    ignore_changes = [task_definition]
  }
  depends_on = [aws_lb_listener_rule.api, aws_iam_role_policy.execution, aws_route_table_association.private]
}
output "api_dns" { value = aws_lb.api.dns_name }
