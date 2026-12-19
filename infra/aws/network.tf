variable "environment" {
  type = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "Select staging or production."
  }
}
variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Supply the dedicated AWS account."
  }
}
variable "region" { default = "ap-south-1" }
variable "web_origin" {
  type = string
  validation {
    condition     = can(regex("^https://[a-z0-9.-]+$", var.web_origin))
    error_message = "Use an HTTPS origin without a trailing slash."
  }
}
variable "certificate_arn" { type = string }
variable "redis_user_group" { type = string }
variable "redis_username" {
  type = string
  validation {
    condition     = var.redis_username != "default" && length(var.redis_username) > 0
    error_message = "Provide a restricted Redis ACL user."
  }
}
variable "image_digest" {
  type    = string
  default = null
  validation {
    condition     = var.image_digest == null || can(regex("^sha256:[a-f0-9]{64}$", var.image_digest))
    error_message = "Use an immutable ECR digest."
  }
}
locals {
  prod  = var.environment == "production"
  name  = "billkart-${var.environment}"
  cidr  = local.prod ? "10.72.0.0/16" : "10.71.0.0/16"
  zones = ["${var.region}a", "${var.region}b"]
  nodes = local.prod ? 2 : 1
}
resource "aws_vpc" "main" {
  cidr_block           = local.cidr
  enable_dns_hostnames = true
  enable_dns_support   = true
}
resource "aws_internet_gateway" "main" { vpc_id = aws_vpc.main.id }
resource "aws_subnet" "public" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  availability_zone = local.zones[count.index]
  cidr_block        = cidrsubnet(local.cidr, 8, count.index)
}
resource "aws_subnet" "private" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  availability_zone = local.zones[count.index]
  cidr_block        = cidrsubnet(local.cidr, 8, 10 + count.index)
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}
resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}
resource "aws_eip" "nat" {
  count  = local.nodes
  domain = "vpc"
}
resource "aws_nat_gateway" "main" {
  count         = local.nodes
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id
  depends_on    = [aws_internet_gateway.main]
}
resource "aws_route_table" "private" {
  count  = local.nodes
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.main[count.index].id
  }
}
resource "aws_route_table_association" "private" {
  count          = 2
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[count.index % local.nodes].id
}
resource "aws_security_group" "tier" {
  for_each = toset(["edge", "api", "data"])
  name     = "${local.name}-${each.key}"
  vpc_id   = aws_vpc.main.id
}
resource "aws_vpc_security_group_ingress_rule" "tls" {
  security_group_id = aws_security_group.tier["edge"].id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}
resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.tier["api"].id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}
locals {
  paths = {
    api   = { source = "edge", dest = "api", port = 8000 }
    db    = { source = "api", dest = "data", port = 5432 }
    cache = { source = "api", dest = "data", port = 6379 }
  }
}
resource "aws_vpc_security_group_ingress_rule" "path" {
  for_each                     = local.paths
  security_group_id            = aws_security_group.tier[each.value.dest].id
  referenced_security_group_id = aws_security_group.tier[each.value.source].id
  from_port                    = each.value.port
  to_port                      = each.value.port
  ip_protocol                  = "tcp"
}
resource "aws_vpc_security_group_egress_rule" "path" {
  for_each                     = local.paths
  security_group_id            = aws_security_group.tier[each.value.source].id
  referenced_security_group_id = aws_security_group.tier[each.value.dest].id
  from_port                    = each.value.port
  to_port                      = each.value.port
  ip_protocol                  = "tcp"
}
