"""Object storage abstraction: S3-compatible (MinIO) in production, memory in tests."""

import os
from typing import Protocol

import boto3
from botocore.client import Config
from botocore.exceptions import ClientError


class KeyNotFound(KeyError):
    """The requested object key does not exist."""


class Storage(Protocol):
    def get(self, key: str) -> bytes: ...
    def put(self, key: str, data: bytes, content_type: str) -> None: ...
    def exists(self, key: str) -> bool: ...


class MemoryStorage:
    def __init__(self) -> None:
        self._objects: dict[str, bytes] = {}

    def get(self, key: str) -> bytes:
        try:
            return self._objects[key]
        except KeyError:
            raise KeyNotFound(key) from None

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self._objects[key] = data

    def exists(self, key: str) -> bool:
        return key in self._objects


_MISSING_CODES = {"NoSuchKey", "404", "NotFound"}


class S3Storage:
    def __init__(self, endpoint: str, bucket: str, access_key: str, secret_key: str) -> None:
        self._bucket = bucket
        self._client = boto3.client(
            "s3",
            endpoint_url=endpoint,
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
            region_name="us-east-1",
            config=Config(s3={"addressing_style": "path"}),
        )

    def get(self, key: str) -> bytes:
        try:
            return self._client.get_object(Bucket=self._bucket, Key=key)["Body"].read()
        except ClientError as e:
            if e.response["Error"]["Code"] in _MISSING_CODES:
                raise KeyNotFound(key) from e
            raise

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self._client.put_object(
            Bucket=self._bucket, Key=key, Body=data, ContentType=content_type
        )

    def exists(self, key: str) -> bool:
        try:
            self._client.head_object(Bucket=self._bucket, Key=key)
            return True
        except ClientError as e:
            if e.response["Error"]["Code"] in _MISSING_CODES:
                return False
            raise


def storage_from_env() -> S3Storage:
    return S3Storage(
        endpoint=os.environ["S3_ENDPOINT"],
        bucket=os.environ["S3_BUCKET"],
        access_key=os.environ["S3_ACCESS_KEY"],
        secret_key=os.environ["S3_SECRET_KEY"],
    )
