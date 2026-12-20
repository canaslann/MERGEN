"""Install MERGEN's pinned local image model, resuming verified ranges."""
from setup_engine import install_model

if __name__ == "__main__":
    install_model("qwen3-vl", "4b",
                  "a1b29c246319cdcb1f3842f36d29f198f737c0cf516ba1bcba34b1b974e87980",
                  "vision-model.json")
