# Private, short-lived transfer area for the reviewed legacy recovery manifest
# and transformed images. The public uploads bucket must never hold this source.
resource "aws_s3_bucket" "legacy_migration" {
  bucket = "${local.name_prefix}-legacy-migration-${random_id.suffix.hex}"

  tags = {
    Name               = "${local.name_prefix}-legacy-migration"
    DataClassification = "Sensitive"
  }
}

resource "aws_s3_bucket_public_access_block" "legacy_migration" {
  bucket = aws_s3_bucket.legacy_migration.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "legacy_migration" {
  bucket = aws_s3_bucket.legacy_migration.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "legacy_migration" {
  bucket = aws_s3_bucket.legacy_migration.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "legacy_migration" {
  bucket = aws_s3_bucket.legacy_migration.id

  rule {
    id     = "expire-recovery-source"
    status = "Enabled"

    filter {}

    expiration {
      days = 3
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

resource "aws_s3_bucket_policy" "legacy_migration_transport" {
  bucket = aws_s3_bucket.legacy_migration.id

  depends_on = [aws_s3_bucket_public_access_block.legacy_migration]

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource = [
          aws_s3_bucket.legacy_migration.arn,
          "${aws_s3_bucket.legacy_migration.arn}/*"
        ]
        Condition = {
          Bool = {
            "aws:SecureTransport" = "false"
          }
        }
      }
    ]
  })
}

resource "aws_iam_role_policy" "ecs_legacy_migration_read" {
  name = "${local.name_prefix}-ecs-legacy-migration-read"
  role = aws_iam_role.ecs_task.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.legacy_migration.arn}/*"
      }
    ]
  })
}

output "legacy_migration_bucket_name" {
  description = "Private short-lived bucket for staged legacy recovery input"
  value       = aws_s3_bucket.legacy_migration.id
}
