"""limn-detect: Offline training, language onboarding, evaluation, and zero-alloc export for limn Detect."""

from .cli import main
from .evaluate import Int8Detector

__all__ = ["Int8Detector", "main"]
