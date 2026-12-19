# GitHub OIDC provider and environment review policies must already be approved.
variable "enable_deploy_role" {
  type    = bool
  default = false
}
variable "peer_account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.peer_account_id)) && var.peer_account_id != var.account_id
    error_message = "Staging and production must use different AWS accounts."
  }
}
resource "aws_iam_role" "release" {
  count = var.enable_deploy_role ? 1 : 0
  name  = "${local.name}-deploy"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect = "Allow", Principal = { Federated = "arn:aws:iam::${var.account_id}:oidc-provider/token.actions.githubusercontent.com" },
    Action = "sts:AssumeRoleWithWebIdentity", Condition = { StringEquals = {
      "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
      "token.actions.githubusercontent.com:sub" = "repo:JayaSurya404/BillKart404:environment:${var.environment}"
    } }
  }] })
}
locals {
  read_image = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"]
}
resource "aws_iam_role_policy" "release" {
  count = var.enable_deploy_role ? 1 : 0
  role  = aws_iam_role.release[0].id
  policy = jsonencode({ Version = "2012-10-17", Statement = concat([
    { Effect = "Allow", Action = ["ecr:GetAuthorizationToken", "ecs:DescribeTaskDefinition", "ecs:RegisterTaskDefinition"], Resource = "*" },
    { Effect = "Allow", Action = concat(local.read_image, ["ecr:DescribeImages", "ecr:CompleteLayerUpload", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:PutImage"]), Resource = aws_ecr_repository.api.arn },
    { Effect = "Allow", Action = ["ecs:DescribeServices", "ecs:UpdateService"], Resource = "arn:aws:ecs:${var.region}:${var.account_id}:service/${local.name}/${local.name}" },
    { Effect = "Allow", Action = "iam:PassRole", Resource = aws_iam_role.execution.arn, Condition = { StringEquals = { "iam:PassedToService" = "ecs-tasks.amazonaws.com" } } }
  ], local.prod ? [{ Effect = "Allow", Action = local.read_image, Resource = "arn:aws:ecr:${var.region}:${var.peer_account_id}:repository/billkart-staging" }] : []) })
}
resource "aws_ecr_repository_policy" "promotion" {
  count      = var.enable_deploy_role && !local.prod ? 1 : 0
  repository = aws_ecr_repository.api.name
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Principal = { AWS = "arn:aws:iam::${var.peer_account_id}:root" }, Action = local.read_image,
    Condition = { ArnEquals = { "aws:PrincipalArn" = "arn:aws:iam::${var.peer_account_id}:role/billkart-production-deploy" } }
  }] })
}
output "deployment_role" { value = one(aws_iam_role.release[*].arn) }
