## Devcontainer Factory

An automated factory for building and publishing devcontainer images and features to Amazon ECR. The factory uses event-driven architecture to trigger builds when configurations are uploaded to S3.

## Architecture

![Architecture Diagram](./assets/build-infrastructure.svg)

The application consists of two main components:

### Warehouse Stack (Stateful)

The warehouse stack provides persistent infrastructure and helper functions:

- **Source Bucket**: S3 bucket with EventBridge notifications enabled for storing devcontainer configurations (.zip files). The newest upload stays, and a version that a new upload replaced is deleted after 7 days
- **Artifact Bucket**: S3 bucket for CodePipeline artifacts, which are deleted after 7 days
- **KMS Keys**: Encryption keys for S3 buckets and ECR repositories
- **ECR Repositories**: Container registries for images and features with image scanning. Untagged images are deleted after 7 days. Image repositories keep the newest 52 releases, delete the images of builds that were not released after 30 days, and do not allow a tag to be overwritten, except `latest` and the tags that start with `dev-`. Feature repositories keep every published version

The source and artifact buckets do not log their requests unless you name a bucket for the logs, see [Access logs](#access-logs).

The stack has termination protection. To delete it, turn the protection off first:

```bash
aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name WarehouseStack
```

### Pipeline Stacks (Stateless)

Each devcontainer image or feature gets its own pipeline stack:

**Image Pipeline** - Multi-architecture container builds:

- Build stage: Parallel ARM64 and AMD64 builds using CodeBuild
- Manifest stage: Creates multi-arch manifest
- Test stage: Parallel architecture-specific testing
- Release stage: Tags the image with `latest` and a release tag, `v` and the UTC time of the release, for example `v20261216-134146`

**Feature Pipeline** - Devcontainer feature publishing:

- Publish stage: Builds and publishes features to shared ECR repository with semantic versioning

## How It Works

1. **Upload Configuration**: Place a devcontainer configuration (.zip) into the source S3 bucket at `devcontainers/{identifier}/source.zip`
2. **EventBridge Trigger**: S3 Object Created event triggers EventBridge rule
3. **Pipeline Execution**: CodePipeline automatically starts with the uploaded configuration
4. **Build Process**: CodeBuild projects execute buildspecs to build container images or features
5. **Push to ECR**: Successfully built artifacts are pushed to their respective ECR repositories

## Deployment

Deploy the factory and pipeline stacks:

```bash
# Deploy warehouse and image pipeline
npx cdk deploy --context namespace=devcontainers --context images=python,node --all

# Deploy warehouse and feature pipeline
npx cdk deploy --context namespace=devcontainers --context features=amazon-q-cli --all
```

## Access logs

The source and artifact buckets do not log their requests. A bucket that logs into itself causes an infinite loop of logs, and this sample creates no bucket for the logs. To turn server access logging on, name an existing bucket in the same account and Region:

```bash
npx cdk deploy --context namespace=devcontainers --context images=python --context accessLogsBucketName=my-access-logs --all
```

The logs go under `{namespace}/source/` and `{namespace}/artifact/` in that bucket. The bucket must:

- use SSE-S3 encryption, because S3 does not deliver logs to a bucket with a KMS key
- have no Object Lock default retention
- allow the S3 logging service to write to it. CDK cannot change the policy of a bucket that it did not create, so add a statement like this one, and narrow it with `aws:SourceArn` once the bucket names are known:

```json
{
  "Sid": "S3ServerAccessLogs",
  "Effect": "Allow",
  "Principal": { "Service": "logging.s3.amazonaws.com" },
  "Action": "s3:PutObject",
  "Resource": "arn:aws:s3:::my-access-logs/devcontainers/*",
  "Condition": { "StringEquals": { "aws:SourceAccount": "111122223333" } }
}
```

Delivery is best effort and can take a few hours, so check that log objects arrive after the first deployment.

## Tags

The factory sets no tags. To tag all stacks of the app, add the tags in `bin/devcontainer-factory.ts`, after the call to `buildFactory`:

```ts
cdk.Tags.of(app).add("owner", "my-team");
```

A tag shows up in cost reports only after you activate its key in the Billing and Cost Management console.

## Operation

After deployment, the factory operates automatically:

1. Get the source bucket name from CloudFormation outputs
2. Package your devcontainer configuration as a .zip file
3. Upload to S3: `aws s3 cp config.zip s3://{bucket-name}/devcontainers/images/{identifier}/source.zip`
4. Monitor pipeline execution in CodePipeline console
5. Pull images from ECR: `docker pull {account}.dkr.ecr.{region}.amazonaws.com/devcontainers/images/{name}:latest`, or use a release tag such as `v20261216-134146` to stay on one release

## Security

See [CONTRIBUTING](CONTRIBUTING.md#security-issue-notifications) for more information.

## License

This library is licensed under the MIT-0 License. See the LICENSE file.
