# Local models: the checker, a local agent, a switcher

All of this is optional. Without it, cards still run; they end as "not checked", and factories cannot draft a plan.

## The checker: any OpenAI-compatible address

The simplest way. Run a model that can see pictures behind an OpenAI-compatible server (llama.cpp's server, LM Studio, Ollama, vLLM) and
write into `lanes.json`:

```json
"checker_url": "http://127.0.0.1:1234/v1",
"checker_model": "the-id-the-server-uses"
```

Front Desk sends `POST {checker_url}/chat/completions` with up to about 15,000 tokens of text and four pictures, so give the model enough context.
There is no field for a key: it is meant for a model on your own PC. If you put a cloud address there, your proof and changes go there.

## A local agent

The lane `local` in the example runs a model through Hermes. Set Hermes's default profile up with your model, remove `off`, and either

- remove `gpu_model`, if the model is always loaded: the lane is then always ready; or
- keep it and use a switcher, if several models share one graphics card.

## A switcher

With one graphics card and several models, something has to load and unload them. Front Desk does not do that. It asks a small HTTP
service, the *switcher*, whose address you put in `switcher` (for example `http://127.0.0.1:8383`). None is included: loading models depends
on your setup. This is all it has to answer:

| Call | Answer or effect |
|---|---|
| `GET /status` | `{"loaded": "<id or null>", "switching": null, "paused": null, "first": null}`. `switching`: a model is being loaded. `paused`: the card is reserved for something else, a lane waits. `first`: see below |
| `POST /load {"model": "<id>"}` | loads it, answers when it is ready |
| `POST /v1/chat/completions` | OpenAI style, with pictures; loads the model named in the request if needed (`dispatcher`: see below). Used by the checker and the factories |
| `POST /first {"mark": "<text>", "seconds": 30}` | optional, see below |

Any other answer to `/first` than success is ignored, so you can leave it out.

**`/first`** is for a dispatcher that runs on the same model as your agents. While it answers you, Front Desk calls this every ten seconds. Until
the time is over (`seconds: 0` ends it), requests that contain `mark`, the first 80 characters of the dispatcher's instructions, go through, and requests of
other agents (those with `tools`) wait. Keep waiting streams alive with comment lines, and let nothing wait for longer than some minutes.

**The dispatcher on a local model.** It can follow whatever model is loaded, so that a chat with it does not push another model out. This is the
switcher's work: in the Hermes profile `dispatcher`, set the switcher as the model's address and `dispatcher` as the model's name. For requests to
the model `dispatcher`, the switcher answers with the loaded model, and loads a larger one when nothing is loaded or the loaded one is too small.
Then tell the window in `lanes.json`:

```json
"dispatcher_follows": true,
"model_names": { "my-35b-model-id": "Big one", "my-4b-model-id": "Small one" },
"too_small": ["my-4b-model-id"]
```

These three only change what the window says; the choice is made in the switcher. Do not use a very small model for the dispatcher: in our own
trial with 12 requests, a 4B model got 4 right and a 35B mixture-of-experts model 11. That is one small trial on one PC, not a benchmark.

Settings of a lane that uses the switcher:

| Setting | Meaning |
|---|---|
| `gpu_model` | the model it needs; it waits while another one is in use |
| `slot` | lanes with the same slot take turns, for example `"gpu"` |
| `may_replace` | models it may push out; also possible for all lanes at the top of `lanes.json` |
| `give_back` | load the model again that was there before the card |

With a switcher, set `checker_model` and leave `checker_url` empty: the checker then waits up to 15 minutes for its model.
