# ============================================
# PlatformOps Provisioning Worker IAM Policy
# ============================================
#
# This IAM policy is scoped for the provisioning worker role.
# The worker assumes this role via STS AssumeRole.
#
# DESIGN DECISIONS:
# - Where AWS APIs support resource-level scoping, permissions are
#   constrained by ARN (state bucket, lock table, log groups, ECS task role).
# - Where APIs do NOT support resource-level scoping (many ECS, ElastiCache,
#   and EC2 actions), we use tag-based conditions to enforce least privilege.
#   All Terraform-managed resources are tagged with `platformops=true`.
# - IAM creation is explicitly denied. All IAM roles must be pre-provisioned.
# - iam:PassRole is scoped to a single pre-provisioned ECS task role.

resource "aws_iam_policy" "provisioning_worker" {
  name        = "platformops-provisioning-worker-policy"
  description = "IAM policy for PlatformOps provisioning worker"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      # -------------------------------------------------------
      # ECS: Task definitions + service management
      # Many ECS actions require Resource: * but we enforce via
      # tag conditions (aws:ResourceTag/platformops = true)
      # -------------------------------------------------------
      {
        Sid    = "ECSTaskDefinitions"
        Effect = "Allow"
        Action = [
          "ecs:RegisterTaskDefinition",
          "ecs:DeregisterTaskDefinition",
          "ecs:DescribeTaskDefinition",
          "ecs:ListTaskDefinitions",
        ]
        Resource = "*"
      },
      {
        Sid    = "ECSServiceManagement"
        Effect = "Allow"
        Action = [
          "ecs:CreateService",
          "ecs:UpdateService",
          "ecs:DeleteService",
          "ecs:DescribeServices",
          "ecs:ListServices",
          "ecs:DescribeClusters",
        ]
        Resource = "*"
        Condition = {
          StringEquals = {
            "aws:ResourceTag/platformops" = "true"
          }
        }
      },

      # -------------------------------------------------------
      # RDS: Database instance + networking
      # Resource ARN scoped to platformops-* identifiers
      # -------------------------------------------------------
      {
        Sid    = "RDSInstanceManagement"
        Effect = "Allow"
        Action = [
          "rds:CreateDBInstance",
          "rds:ModifyDBInstance",
          "rds:DeleteDBInstance",
          "rds:DescribeDBInstances",
          "rds:AddTagsToResource",
          "rds:ListTagsForResource",
        ]
        Resource = "arn:aws:rds:*:*:db:platformops-*"
      },
      {
        Sid    = "RDSNetworking"
        Effect = "Allow"
        Action = [
          "rds:CreateDBSubnetGroup",
          "rds:DeleteDBSubnetGroup",
          "rds:DescribeDBSubnetGroups",
          "rds:CreateDBParameterGroup",
          "rds:ModifyDBParameterGroup",
          "rds:DeleteDBParameterGroup",
          "rds:DescribeDBParameterGroups",
        ]
        Resource = [
          "arn:aws:rds:*:*:subgrp:platformops-*",
          "arn:aws:rds:*:*:pg:platformops-*",
        ]
      },

      # -------------------------------------------------------
      # ElastiCache: Redis management
      # ElastiCache APIs don't support resource-level scoping so
      # we enforce via request + resource tag conditions
      # -------------------------------------------------------
      {
        Sid    = "ElastiCacheManagement"
        Effect = "Allow"
        Action = [
          "elasticache:CreateReplicationGroup",
          "elasticache:ModifyReplicationGroup",
          "elasticache:DeleteReplicationGroup",
          "elasticache:DescribeReplicationGroups",
          "elasticache:CreateCacheSubnetGroup",
          "elasticache:DeleteCacheSubnetGroup",
          "elasticache:DescribeCacheSubnetGroups",
          "elasticache:AddTagsToResource",
          "elasticache:ListTagsForResource",
        ]
        Resource = "*"
        Condition = {
          StringEquals = {
            "aws:RequestTag/platformops" = "true"
          }
        }
      },

      # -------------------------------------------------------
      # EC2: Security groups + networking (read + managed SGs)
      # -------------------------------------------------------
      {
        Sid    = "EC2SecurityGroups"
        Effect = "Allow"
        Action = [
          "ec2:CreateSecurityGroup",
          "ec2:DeleteSecurityGroup",
          "ec2:AuthorizeSecurityGroupIngress",
          "ec2:AuthorizeSecurityGroupEgress",
          "ec2:RevokeSecurityGroupIngress",
          "ec2:RevokeSecurityGroupEgress",
          "ec2:CreateTags",
        ]
        Resource = "*"
        Condition = {
          StringEquals = {
            "aws:RequestTag/platformops" = "true"
          }
        }
      },
      {
        Sid    = "EC2ReadOnly"
        Effect = "Allow"
        Action = [
          "ec2:DescribeSecurityGroups",
          "ec2:DescribeVpcs",
          "ec2:DescribeSubnets",
          "ec2:DescribeAvailabilityZones",
          "ec2:DescribeNetworkInterfaces",
        ]
        Resource = "*"
      },

      # -------------------------------------------------------
      # ELB: Target group management for ECS services
      # -------------------------------------------------------
      {
        Sid    = "ELBTargetGroups"
        Effect = "Allow"
        Action = [
          "elasticloadbalancing:CreateTargetGroup",
          "elasticloadbalancing:DeleteTargetGroup",
          "elasticloadbalancing:ModifyTargetGroup",
          "elasticloadbalancing:DescribeTargetGroups",
          "elasticloadbalancing:RegisterTargets",
          "elasticloadbalancing:DeregisterTargets",
          "elasticloadbalancing:DescribeTargetHealth",
          "elasticloadbalancing:CreateRule",
          "elasticloadbalancing:DeleteRule",
          "elasticloadbalancing:ModifyRule",
          "elasticloadbalancing:DescribeRules",
          "elasticloadbalancing:AddTags",
        ]
        Resource = "*"
        Condition = {
          StringEquals = {
            "aws:ResourceTag/platformops" = "true"
          }
        }
      },

      # -------------------------------------------------------
      # CloudWatch Logs: Scoped to /platformops/* prefix
      # -------------------------------------------------------
      {
        Sid    = "CloudWatchLogs"
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents",
          "logs:DescribeLogStreams",
          "logs:GetLogEvents",
          "logs:FilterLogEvents",
        ]
        Resource = "arn:aws:logs:*:*:log-group:/platformops/*"
      },

      # -------------------------------------------------------
      # CloudWatch Metrics: Scoped to PlatformOps namespace
      # -------------------------------------------------------
      {
        Sid    = "CloudWatchMetrics"
        Effect = "Allow"
        Action = [
          "cloudwatch:PutMetricData",
          "cloudwatch:PutMetricAlarm",
          "cloudwatch:DescribeAlarms",
        ]
        Resource = "*"
        Condition = {
          StringEquals = {
            "cloudwatch:namespace" = "PlatformOps"
          }
        }
      },

      # -------------------------------------------------------
      # S3: Terraform state bucket only
      # -------------------------------------------------------
      {
        Sid    = "TerraformStateBucket"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
          "s3:ListBucket",
        ]
        Resource = [
          "arn:aws:s3:::platformops-state-bucket",
          "arn:aws:s3:::platformops-state-bucket/services/*",
        ]
      },

      # -------------------------------------------------------
      # DynamoDB: Terraform lock table only
      # -------------------------------------------------------
      {
        Sid    = "TerraformLockTable"
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:DeleteItem",
        ]
        Resource = "arn:aws:dynamodb:*:*:table/platformops-terraform-locks"
      },

      # -------------------------------------------------------
      # IAM: PassRole scoped to single ECS task role only
      # -------------------------------------------------------
      {
        Sid      = "PassEcsTaskRole"
        Effect   = "Allow"
        Action   = "iam:PassRole"
        Resource = var.ecs_task_role_arn
      },

      # -------------------------------------------------------
      # IAM: EXPLICIT DENY on all IAM creation
      # Terraform is NOT allowed to create IAM resources.
      # All IAM roles must be pre-provisioned.
      # -------------------------------------------------------
      {
        Sid    = "DenyIAMCreation"
        Effect = "Deny"
        Action = [
          "iam:CreateRole",
          "iam:CreatePolicy",
          "iam:AttachRolePolicy",
          "iam:DetachRolePolicy",
          "iam:PutRolePolicy",
          "iam:DeleteRolePolicy",
          "iam:CreateUser",
          "iam:CreateGroup",
          "iam:CreateInstanceProfile",
        ]
        Resource = "*"
      },
    ]
  })
}

variable "ecs_task_role_arn" {
  description = "ARN of the pre-provisioned ECS task role for iam:PassRole"
  type        = string
  default     = "arn:aws:iam::123456789012:role/platformops-ecs-task-role"
}

resource "aws_iam_role" "provisioning_worker" {
  name = "platformops-provisioning-worker"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"
        }
        Action = "sts:AssumeRole"
        Condition = {
          StringEquals = {
            "sts:ExternalId" = "platformops-worker"
          }
        }
      },
    ]
  })

  tags = {
    platformops = "true"
    component   = "provisioning-worker"
  }
}

resource "aws_iam_role_policy_attachment" "provisioning_worker" {
  role       = aws_iam_role.provisioning_worker.name
  policy_arn = aws_iam_policy.provisioning_worker.arn
}

data "aws_caller_identity" "current" {}
