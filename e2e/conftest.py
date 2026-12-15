import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="session", autouse=True)
def published_artifact():
    # Every browser scenario serves the same _site directory the Pages workflow publishes.
    subprocess.run(["npm", "run", "build"], cwd=REPO, check=True)
