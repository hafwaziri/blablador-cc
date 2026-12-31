# blablador-cc

An unofficial launcher that runs [Claude Code](https://code.claude.com/docs) (the "cc" in the name) with the open models on [Helmholtz Blablador](https://sdlaml.pages.jsc.fz-juelich.de/ai/guides/blablador_about/).

`blablador-cc` starts your installed copy of Claude Code, connects it directly to Blablador, and keeps its settings and history apart from your normal `claude` setup.

It is not a coding tool of its own, and not affiliated with Anthropic or Forschungszentrum Jülich. It does not give you access to Anthropic's Claude models. Blablador also has [its own apps and coding agent](https://surak.github.io/blablador-ios/).

## Install

You need Node.js 22 or later, [Claude Code](https://code.claude.com/docs/en/setup) 2.1.324 or later, and a Blablador account.

```bash
npm install -g blablador-cc
blablador-cc setup
```

`setup` opens your browser, where you approve an API key for this computer. You can also paste a key you already have.

To update, run `npm install -g blablador-cc@latest`. You'll see a notice when there is a new version.

It has only been used on Linux so far.

## Use

```bash
blablador-cc                          # open a session in this folder
blablador-cc "fix the failing test"   # start with a message
blablador-cc --model kimi             # part of a model name is enough
blablador-cc -p "Explain this repo"   # Claude Code options work as usual
blablador-cc mcp list                 # so do its commands
```

Switch models inside a session with `/model`.

| Command | |
|---|---|
| `setup` | Store a key and choose a default model |
| `login`, `logout` | Replace or remove the key |
| `models` | List the available models |
| `status` | Show the current settings |
| `doctor` | Check that everything works |
| `import` | Copy your `CLAUDE.md`, skills and MCP servers from your normal setup |
| `help` | Show help; `help claude` lists Claude Code's options |

If a Claude Code command has the same name as one of these, put `claude` in front: `blablador-cc claude doctor`.

## Tools

Sessions can also use these Blablador services. Ask in plain words, for example "transcribe memo.mp3".

| Tool | |
|---|---|
| Web search | Replaces Claude Code's own search, which needs Anthropic's servers |
| OCR | Images and PDFs, up to 10 pages at a time. PDFs need `pdftoppm` from [Poppler](https://poppler.freedesktop.org) |
| Images | Create or edit. Uses Qwen-Image, or FLUX.2 (non-commercial licence) if you ask for "flux" |
| Text to speech | Saves an MP3 |
| Transcription | Audio and video files |
| Reranking | Sorts passages by relevance to a question |

New files are saved in the current folder and never replace existing ones.

## Settings

Everything is stored in `~/.config/blablador-cc`, or `%APPDATA%\blablador-cc` on Windows. You can add a `config.json` there; these are the defaults:

```json
{
  "model": "alias-code",
  "tiers": { "opus": "alias-kimi-k31-pro", "sonnet": "alias-code", "haiku": "alias-code" },
  "privacy": true,
  "tools": true,
  "updateCheck": true
}
```

- `tiers`: the models used when Claude Code or a subagent asks for `opus`, `sonnet` or `haiku`
- `privacy`: turns off Claude Code's telemetry, error reports and update checks, so update Claude Code yourself
- `tools`: turns the tools above on or off
- `updateCheck`: asks npm once a day whether there is a new version of `blablador-cc`

Claude Code's own settings for these sessions are in the `claude` subfolder.

## Limitations

- Rate limits apply per key and per model, and parallel subagents can reach them quickly. If you hit one, wait or switch models. See [Blablador's limits](https://sdlaml.pages.jsc.fz-juelich.de/ai/guides/blablador_rate_limits/).
- A long conversation may not fit a smaller model ("Input length exceeds"). Switch back, run `/compact`, then switch again.
- Sessions ask before acting by default, because the safety check behind Claude Code's auto mode runs on Anthropic's servers.
- Remote Control, voice dictation and cloud sessions need a claude.ai login and don't work.
- For background sessions, type `blablador-cc attach` where Claude Code suggests `claude attach`.
- The costs Claude Code shows are not real charges.
- With `-p`, Claude Code prints a harmless `unrecognized_model` line.

If something else goes wrong, start with `blablador-cc doctor`.

### If a Claude Code update breaks something

`doctor` shows the newest Claude Code version this release was tested with. To go back to it, run `claude install <version>`, or `npm install -g @anthropic-ai/claude-code@<version>` if you installed Claude Code with npm. This also changes your normal `claude`, which may update itself again unless you [turn off automatic updates](https://code.claude.com/docs/en/setup#disable-auto-updates).

## Privacy

Your prompts, and the files and command output Claude Code reads, go to Blablador, which [says](https://sdlaml.pages.jsc.fz-juelich.de/ai/guides/blablador_about/) it does not store them. Most models run in Jülich; `deepseek-v4.1-flash-at-hzdr` runs at HZDR.

When you get a key through the browser, your computer's name is sent to Blablador, so you can recognise the key in [your list](https://token.blablador.fz-juelich.de).

Some data goes elsewhere:

- Web searches are passed on to public search engines, without your key.
- Before opening a web page, Claude Code sends its hostname to Anthropic for a safety check. Setting `"skipWebFetchPreflight": true` in `claude/settings.json` turns the check off.
- The update check contacts `registry.npmjs.org`. It sends no key or usage data.
- MCP servers and plugins you add may contact other services.

Claude Code saves conversations as plain text in the `claude` folder. [SECURITY.md](SECURITY.md) explains how your key is handled.

## Uninstall

```bash
blablador-cc logout
npm uninstall -g blablador-cc
rm -r ~/.config/blablador-cc   # also deletes your saved conversations
```

## Development

```bash
git clone https://github.com/hafwaziri/blablador-cc.git
cd blablador-cc
npm install
npm test              # offline
npm run test:claude   # your Claude Code against a fake Blablador, no key needed
npm run test:live     # sends a few requests with your key
```

To release, change the version with `npm version`, push, and publish a GitHub release with the same tag. GitHub then tests it and publishes it to npm.

## Terms

The [Helmholtz Cloud terms](https://helmholtz.cloud/terms-of-use) rule out private and economic use, so check that yours is allowed. [Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance) apply to Claude Code, which Anthropic [does not support](https://code.claude.com/docs/en/llm-gateway) with other models. Each model has its own licence.

If Blablador helped with something you publish, please [acknowledge it](https://sdlaml.pages.jsc.fz-juelich.de/ai/guides/blablador_acknowledgements/).

The code is under the [MIT licence](LICENSE). Model discovery was informed by [D3mianGianoz/blablador](https://github.com/D3mianGianoz/blablador).
