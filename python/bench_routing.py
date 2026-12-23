"""Measure when Qwen3.5 should reason before answering. Uses no personal data.

Reasoning takes 25-45 seconds on a 4 GB card, so a plain question that is
marked as hard feels broken, while a missed hard one gives a wrong answer.
"""
import json
import re
import time

import bench_models as bench

RULES = {
    "current": re.search(r'REASONING_RULE: &str = r#"(.*?)"#;', bench.rust("ollama_engine.rs"), re.S).group(1),
    "strict": ("Decide whether a question needs long step-by-step work. Output 1 only for multi-step math or logic puzzles, "
               "finding a bug in given code, proofs, or planning with several constraints. Output 0 for everything else: chat, "
               "advice, facts, how-to questions, explanations, definitions, writing, translation and summaries. "
               "If unsure output 0. Return only 0 or 1."),
}

def main():
    cases = json.loads((bench.ROOT / "tests/model_routing.json").read_text("utf8"))
    lock = bench.lock_engine()
    folder = bench.OUT / time.strftime("routing-%Y%m%d-%H%M%S")
    folder.mkdir(parents=True)
    files = bench.model_files(bench.NEW)
    server, _ = bench.start_server({"model": files["model"]}, None, folder / "routing.log")
    results = {}
    try:
        for name, rule in RULES.items():
            wrong, seconds = {"hard": [], "plain": []}, []
            for kind, texts in cases.items():
                for text in texts:
                    reply = server.ask({
                        "messages": [{"role": "system", "content": rule}, {"role": "user", "content": text[:900]}],
                        "stream": True, "temperature": 0, "max_tokens": 3, "cache_prompt": True,
                        "chat_template_kwargs": {"enable_thinking": False},
                        "response_format": {"type": "json_schema", "json_schema": {"schema": {"type": "integer", "enum": [0, 1]}}}})
                    seconds.append(reply["seconds"])
                    if (reply["answer"].strip() == "1") != (kind == "hard"):
                        wrong[kind].append(text)
            results[name] = {"missed hard": wrong["hard"], "needlessly hard": wrong["plain"], "seconds": bench.median(seconds)}
            print(f"{name}: hard {len(cases['hard']) - len(wrong['hard'])}/{len(cases['hard'])}, plain "
                  f"{len(cases['plain']) - len(wrong['plain'])}/{len(cases['plain'])}, {bench.median(seconds):.2f}s", flush=True)
    finally:
        server.close()
        lock.close()
    (folder / "routing.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), "utf8")
    print("DONE")


if __name__ == "__main__":
    try:
        main()
    except bench.Stop as problem:
        print(problem)
