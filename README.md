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

## Deployment

Install the dependencies once, then deploy the factory and pipeline stacks. The `namespace` is `devcontainers` unless you pass `--context namespace=<name>`:

```bash
npm ci

# Deploy warehouse and image pipeline
npx cdk deploy --context images=python,node --all

# Deploy warehouse and feature pipeline
npx cdk deploy --context features=kiro-cli --all
```

An image and a feature cannot have the same name. `images=kiro` together with `features=kiro` fails synthesis with `There is already a Construct with name 'Repository-kiro'`.

## Operation

After deployment, the factory operates automatically:

1. Get the source bucket name from the `SourceBucketName` output of `WarehouseStack`
2. Package your devcontainer configuration as a .zip file
3. Upload to S3: `aws s3 cp config.zip s3://{bucket-name}/devcontainers/images/{name}/source.zip`, or to `devcontainers/features/{name}/source.zip` for a feature. The S3 Object Created event triggers an EventBridge rule, and CodePipeline starts with the uploaded configuration (using the S3 object version id)
4. Monitor pipeline execution in CodePipeline console. CodeBuild projects execute the buildspecs and push the built image or feature to its ECR repository. An image carries only `dev-` tags until the Release stage has finished
5. Pull images from ECR: `docker pull {account}.dkr.ecr.{region}.amazonaws.com/devcontainers/images/{name}:latest`, or use a release tag such as `v20261216-134146` to stay on one release

## Security

See [CONTRIBUTING](CONTRIBUTING.md#security-issue-notifications) for more information.

## License

This library is licensed under the MIT-0 License. See the LICENSE file.
