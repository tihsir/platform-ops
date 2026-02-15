variable "name_prefix" {
  description = "Resource naming prefix (platformops-{serviceName}-{env})"
  type        = string
}

variable "vpc_id" {
  description = "ID of the existing VPC"
  type        = string
}

variable "subnet_ids" {
  description = "List of subnet IDs for ECS tasks"
  type        = list(string)
}

variable "alb_listener_arn" {
  description = "ARN of the existing ALB HTTPS listener"
  type        = string
}

variable "ecs_cluster_arn" {
  description = "ARN of the existing ECS cluster"
  type        = string
}

variable "container_image" {
  description = "Docker image URI for the service"
  type        = string
}

variable "container_port" {
  description = "Port exposed by the container"
  type        = number
  default     = 3000
}

variable "cpu" {
  description = "CPU units for the task (1024 = 1 vCPU)"
  type        = number
  default     = 256
}

variable "memory" {
  description = "Memory in MiB for the task"
  type        = number
  default     = 512
}

variable "desired_count" {
  description = "Number of task instances"
  type        = number
  default     = 2
}

variable "health_check_path" {
  description = "Path for ALB health check"
  type        = string
  default     = "/health"
}

variable "environment_variables" {
  description = "Environment variables for the container"
  type        = map(string)
  default     = {}
}

variable "execution_role_arn" {
  description = "ARN of the pre-provisioned ECS execution role"
  type        = string
}

variable "task_role_arn" {
  description = "ARN of the pre-provisioned ECS task role"
  type        = string
}

variable "tags" {
  description = "Resource tags (must include platformops=true, service_id, env, owner)"
  type        = map(string)
}

variable "listener_priority" {
  description = "Priority for the ALB listener rule"
  type        = number
  default     = 100
}

variable "host_header" {
  description = "Host header for ALB routing"
  type        = string
  default     = ""
}
