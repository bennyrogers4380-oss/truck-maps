# Makes the pipeline package (pipeline/) importable for QA's pipeline tests (e.g. `from passes_under import derive`).
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "pipeline"))
