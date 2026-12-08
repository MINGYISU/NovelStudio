NovelStudio cold backup (folder format, version 2).
This folder is a complete, self-contained copy of one book. Nothing here needs NovelStudio to be read.
- manifest.json describes the backup; book.json holds the book details and settings.
- manuscript/ lists the sections in reading order (index.json). Each numbered folder is one section:
  text.txt is its readable text, content.jsonl is the same text with formatting (one block per line).
  Print the whole manuscript in order with: cat manuscript/*/text.txt*
  (the * also picks up text.txt.part-0001, ... of a text file over 64 MiB, in the right order).
- trash/ holds deleted-but-recoverable sections in the same layout.
- codex/ holds characters and worldbuilding, maps/ the story diagrams, foreshadows.jsonl the setup/payoff threads.
- images/ holds the pictures as ordinary files; images/index.json lists their original names.
  Sections refer to images by asset id ('image' blocks in content.jsonl, 'headerAssetId' in section.json).
- A file over 64 MiB is stored in parts. Join them in order, into a file outside this folder: cat name.part-* > ~/name
- Check that nothing is missing or changed, inside this folder: cat SHA256SUMS* | shasum -a 256 -c
- Restore with NovelStudio: Library > New > Import, or `npm run restore:cold -- <this folder>`.
- Format specification: docs/COLD_BACKUP_FORMAT.md in the NovelStudio repository.
