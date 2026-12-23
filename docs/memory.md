[MERGEN](../README.md) / [Desktop](../ui/README.md) / [CLI](cli.md) / [Engine](engine.md) / [Memory and search](memory.md)

# Memory and search

The examples below use the CLI. In the desktop app, open **Personal memory** to inspect or change your saved profile. Direct file attachments stay with their chat. The **Documents** panel maintains its own shared index.

## Automatic search in past conversations

For a fresh installation, install `numpy`, `onnxruntime` and `tokenizers` in
the Python environment available to `python -I`. Run
`python scripts/setup_recall.py` once to download and verify the pinned
[multilingual MiniLM encoder](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2)
and tokenizer (about 128 MB in `.tools/recall`). No downloads occur during chat.
The optional worker runs on the CPU.
Set `MERGEN_RECALL=off` to skip the worker. Missing components leave ordinary
chat and automatic profile capture available.

Questions about earlier messages, such as “Dün sana ne sormuştum?” or “What
did we talk about last week?”, are answered from the saved turns by date and
topic. They do not need the encoder. If nothing matches, the model is told so.
Web questions and the start of their answers can be found this way too.
Computer actions appear in recaps of a chat, but not in semantic search.
Turns with attachments stay in their own chat.

Normal chats index saved turns in the same unencrypted SQLite file. Newest
turns are indexed first. Results may be incomplete while indexing. Even a
fresh normal chat can retrieve one relevant older user passage. A source
marker such as `↳ Sohbet #3` identifies the chat used. Summaries use selected
passages from both speakers and may omit details. Matches are estimates and
can miss relevant messages or select the wrong one. Private and explicitly
unsaved turns skip retrieval and indexing. Deleting a chat removes its index.
Run `python -X utf8 python/bench_recall.py` for a GPU check with temporary
sample conversations, including cross-language search and privacy checks.

The CPU worker automatically builds extractive summaries in the background.
It selects up to three diverse passages per block of 24 turn IDs in each chat,
favoring decisions and goals. SQLite stores references to the original turns.
Summary requests combine these references with recent turns. Updating a fact
invalidates affected references. Deleting a chat also removes its summaries.

## Personal memory

You can ask in plain sentences, without a command and without the model:
“bunu hatırla: ...”, “unutma, sınavım 12 Ocak'ta”, “projemi unut”, “hafızanda ne
var?”, “remember that ...”, “forget my project”, “what do you know about me?”.
MERGEN writes or reads the database and reports what it holds. Sentences that
fit no field become “Not 1”, “Not 2” and so on. Removing everything asks for a
confirmation first. Passwords, card and ID numbers are refused. In a private
chat the reply says that memory is off.

Automatic capture is on by default in normal interactive chats. After a
successful reply, simple statements such as “Projemin adı Kuzey” or
“My project is now called Atlas” can update the profile directly.
Other eligible messages are queued by turn ID. After 400 ms of idle time at
the input prompt, the same local model checks them for a name, preferred
form of address, project, occupation, employer, response language or style,
tools, interests and long-term goals. The extractor reads only the original
user message. Only short values grounded in the message are accepted. Extraction
can miss or misinterpret details, especially in mixed or hypothetical messages.

Plain statements about studies, dated exams and deadlines, long-term goals,
favorites and named relatives are taken word for word right away. Questions,
guesses, quotations and incomplete sentences are ignored.

If the model cannot be reached, the message waits 30 seconds, then 2 minutes,
10 minutes and an hour, also across restarts. After that it is dropped. An
unreadable reply drops it at once.

Submitting input interrupts a running extraction request. The model stays
loaded. An in-flight GPU operation can still add latency. The CPU indexer
yields between batches and starts catching up during model load. Explicit
recall may index one batch on demand. Idle capture resumes oldest first.
Newer direct edits and removals take priority over pending analysis.
Normal shutdown allows up to three seconds for pending extraction, then
unfinished work resumes in a later normal session. The queue uses the
local history database. Deleting a conversation removes its queued work.
Private sessions skip this queue. Disabling capture clears pending work.

The CLI announces changed fields at a prompt boundary. Inspect them with `/hafıza` or remove
individual entries with `/unut`. Type `/otomatik` to stop future automatic
writes to the profile across restarts. History search remains independent.
Previously saved information still applies. To pin
or correct a value, choose `/hatırla` and enter the same label followed by
its value. Automatic capture does not overwrite manually saved entries.

Repeated confirmations reinforce one entry. Capitalization, spacing and
common Turkish/English names for the reply language are normalized.
New affirmative values replace single-valued fields. Tools and interests
can accumulate, with explicit switches such as “Rust yerine Go kullanıyorum”
replacing the named item. Explicit retractions like “I no longer use Rust”
or “Geçen ay Acme'den ayrıldım” can retire a matching automatic value.
Inactive entries are kept for inspection and removal but excluded from the
active profile. A later affirmative statement can reactivate a field.
If an existing project is active, “I'm working on a new project called Orion”
can prompt a clarification. Answer “Both” or “Replace it”, or “İkisi de” or
“Yerini alıyor”, in the next message. This choice expires when the chat changes.
Indirect statements and other fields may still need an explicit correction.

Entries are stored separately from transcripts in the same unencrypted local
SQLite file. Skipping a profile entry does not remove the original message
from normal chat history. Avoid entering passwords and secrets. Private
mode disables both capture and profile access. Explicit phrases such as
`bunu kaydetme` or `don't save this` skip the current pair in both history
and memory. The model answers these messages without prior chat context or
saved profile entries. This phrase check does not
delete earlier entries. Use private mode for an entire unsaved conversation.

The profile stores up to 16 KiB, with at most 512 bytes per entry.
Each normal request includes up to 512 bytes of profile information.
Larger profiles are prioritized using relevance, user preferences, recent
confirmations and frequency. Confirmation bonuses are capped. Deleting
the source conversation removes its contribution to the bonus.
Long prompts leave less room for profile entries and history excerpts.
Private sessions and one-shot requests do not use this profile.

Deleting a chat preserves the profile. Forgetting a fact does not rewrite
old messages that mention it. On replacement or removal, MERGEN keeps these
turns out of live context, retrieval and summaries: the ones the value was
learned from, your own statements of it as whole words, and questions about the
field whose answer repeated it. “Where should we go” survives the removal of the
tool Go. `turn_retired` records the reason. Setting the same value again brings
the turns back. Paraphrases can be missed. Use private mode for isolation.

### Hidden turns from older versions

Older versions hid every turn that contained a replaced value and recorded no
reason. The first start after the update copies `history.sqlite3` to
`history.backup.sqlite3` next to it, then corrects the marks once
(`PRAGMA user_version` 1). Without a copy nothing is changed. The rules are:

- Web questions become searchable. Actions and attachments stay hidden from
  search, and all three return to their own chat.
- Another hidden turn stays hidden only if your message states or asks for a
  profile fact that is not true in the current profile. All others return.
- If such a fact becomes true again, its turn returns as well.

The value of a deleted entry is unknown, so a statement of a field you had named
yourself can return. To go back, close MERGEN and rename the copy. Deleting a
chat also deletes the copy, because it still contains that chat.

### When saving fails

The chat stays open. MERGEN reopens the file and tries once more. After that it
holds up to 50 turns in memory and saves them with the next one, in their own
chats. Closing the app before then loses them.

### Actions and context

The chat model has no tools. Computer actions reach it as a labelled log with
the result, never as its own words. If a reply still claims an action that is
not in the log, MERGEN replaces it with a correction. This check covers the
start of a reply and common wording only.

The history budget uses an estimate of tokens fitted to the published Qwen
vocabulary, and grows stricter if Ollama reports more. The context size is
unchanged.

After GPU setup, run `python -X utf8 python/check_personal_memory.py`
to test migration, recall, edits, deletion and privacy in a temporary directory.
Run `python -X utf8 python/check_auto_memory.py` for automatic capture and opt-out tests.
Run `python -X utf8 python/check_memory_updates.py` to check bilingual
corrections, duplicate confirmations and recall across restarts.
Run `python -X utf8 python/check_background.py` for idle capture and lifecycle
checks. With NVIDIA's `nvidia-smi` on PATH, `python -X utf8 python/bench_background.py`
measures first output, time until the next prompt and device utilization
during six two-message exchanges. Pass `--delay-ms 520` to test a follow-up
during extraction. GPU sampling excludes startup and the final queue drain.
