const m = (id, max_model_len, root) => ({ id, max_model_len, root });
export const RAW = [
  m('Qwen 4 35B - very fast everyday chat, code & images, 256k context', 262144, 'q4'), m('alias-qwen4-35b', 262144, 'q4'), m('alias-code', 262144, 'q4'),
  m('Kimi K3.1 Pro - strongest all-rounder: reasoning, code, images', 1048576, 'k'), m('alias-kimi-k3-1m', 1048576, 'k'), m('alias-kimi-k31-pro', 1048576, 'k'),
  m('GPT-OSS-120b - an open model', 131072, 'g'), m('alias-fast', 131072, 'g'),
  m('Qwen 3.8 Flash Next 125B - strong', 940000, 'q3'), m('alias-large', 940000, 'q3'),
  m('MiMo V2.6 Pro - deep', 1048576, 'mp'), m('alias-huge', 1048576, 'mp'), m('alias-mimo-v2.6-pro', 1048576, 'mp'),
  m('MiMo V2.6 Flash - fast', 524288, 'mf'), m('alias-mimo-v2.6-flash', 524288, 'mf'),
  m('deepseek-v4.1-flash-at-hzdr', null, null), m('alias-ocr', 262144, null), m('alias-qwen3-8b-reranking', 131072, 'r'),
  m('alias-image', null, 'i'), m('alias-clef', 16384, 'c'), m('text-embedding-ada-002', 8192, 'e'), m('trustllm-v2-8b-sft', 4096, 't'),
];
