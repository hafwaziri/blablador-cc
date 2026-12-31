# Security

Report vulnerabilities [privately on GitHub](https://github.com/hafwaziri/blablador-cc/security/advisories/new), not in a public issue.

## Your API key

`blablador-cc login` can request a key that you approve in your browser. Approve only if the code in the browser matches the one in your terminal.

The key is stored in the macOS keychain or the Linux Secret Service. If neither is available, and always on Windows, it is saved as plain text in the config folder. On Linux and macOS, only your user can read that file.

If `BLABLADOR_API_KEY` or `BLABLADOR_API_TOKEN` is set, it is used instead.

Claude Code gets the key by running `blablador-cc token`, so it is not written to Claude Code's settings. It is sent only to `https://api.blablador.fz-juelich.de`, unless you change the address with `BLABLADOR_BASE_URL`.

Claude Code's Read tool can't open the key file, but a shell command you approve can. If the key may have leaked, [replace it](https://token.blablador.fz-juelich.de).

## Tools

- OCR, image editing and transcription upload the file you name. They accept only images, PDFs and recordings, and check the content rather than the name.
- These uploads ignore Claude Code's Read rules: if you approve one, it can send an image that Read is blocked from opening.
- Web search results may contain text meant to mislead the model.

## Imported settings

`blablador-cc import` copies MCP server settings as they are, including any passwords or keys in them. The copy is readable only by you on Linux and macOS.
