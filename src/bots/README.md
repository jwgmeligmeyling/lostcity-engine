# Computer players

A world full of players that are run by the engine. They log in, skill, fight, bank, trade, level up, chat, make friends, die and go to bed. A language model is their mind, so you can talk to them in your own words and ask them along.

## Switching them on

Open the setup page (`npm run setup`, or http://localhost:8898/setup while the world is running) and look for **Computer players**. The same settings are in `data/config/world.json`:

```json
{
    "bots": {
        "enabled": true,
        "count": 150,
        "chattiness": 100,
        "pvp": true,
        "llm": {
            "provider": "openai",
            "baseUrl": "http://localhost:11434/v1",
            "model": "qwen3:4b-instruct"
        }
    }
}
```

| Setting | |
| --- | --- |
| `count` | How many are online at the same time. There are more accounts than that: they come and go. |
| `chattiness` | How much they talk, in percent. 0 makes them speak only when spoken to, or when something comes up while they are teamed up with you. |
| `pvp` | Whether they attack humans in the Wilderness. They always fight back, and help you when somebody attacks you. |
| `dataDir` | Where their accounts are kept. Delete the folder to start over with new players. |
| `llm.provider` | `openai` for everything that speaks the Chat Completions protocol (Ollama, LM Studio, llama.cpp, vLLM, OpenAI, OpenRouter, Gemini, Mistral, ...), `anthropic`, or `none`. |
| `llm.baseUrl` | Address of the service. |
| `llm.model` | Any model that supports tool calling and can read 8192 tokens at once. Ollama is told to make room for that. In LM Studio, llama.cpp and vLLM the context length is a setting. |
| `llm.apiKey` | For online services. The environment variable `BOTS_LLM_API_KEY` goes first. The setup page can only test with that one after a restart with the new service. |
| `llm.extra` | Json that is added to every request, for example `{"reasoning_effort": "low"}`. Ollama understands those and its own: `{"think": false}` or `{"options": {"num_ctx": 16384}}`. |
| `llm.callsPerMinute`, `llm.concurrency` | Limits for all of them together. `concurrency` is how many think at the same time. 0 chooses for you: one at a time for a model on your own computer, four for a service. |
| `llm.dailyTokens` | They stop thinking when these are used up. 0 is no limit. |

Without a language model they still play, but choose what to do by taste and chance, and do not talk.

Nobody can log in under the name of one of them. They leave the names of humans alone as well, but only know those with a save file in `data/players`. When the login server runs on another computer, one of them may have the name of somebody there: as soon as that person logs in with the right password the computer player leaves for good, and they can get in as soon as it is gone.

http://localhost:8898/bots shows who is online, what they are doing, what is on their mind and how much thinking is going on.

### What it costs

The first line of a conversation is about 2800 tokens in, every one after that about 50 more. A model or service with a prompt cache only reads what is new, so the first answer takes longest. Only what matters is thought about: a human who says something goes before everything else, chit-chat happens only when a human is close enough to hear it, and in a world without humans they do not think at all.

How long you wait for an answer decides whether it feels like a conversation. **Test the model** on the setup page has a short chat with it and tells you how long that took:

| Runs on | An answer takes about |
| --- | --- |
| A graphics card, or an online service | Usually a few seconds or less |
| The processor alone, with a model of 4 billion parameters | 10 to 15 seconds, and up to 30 for the first one |

As long as a slow model is talking to you, the others leave it alone, because it would have to read everything again after a thought of somebody else. With Ollama it also starts reading as soon as you stop next to somebody, so that the first answer comes sooner. After a start nobody talks until the model has been loaded. Models that think at length before they answer are too slow for a conversation: turn that off with `extra`, or take one that does not.

A bigger model makes better company, as long as it is fast enough. One of 4 billion parameters answers, mostly sticks to the facts and does what it says, but do not expect wit.

## How to talk to them

Just like you would to a player.

- *"wana team up? going to kill hill giants"* They come along, fight what you fight, share food and tell you when they run out.
- *"follow me"*, *"attack the guard"*, *"help im dying"*, *"u can go now thx"*
- *"selling 100 lobs 15k"*, *"can i borrow a rune scim"*, *"got any food?"*
- *"got any spare gear for a noob?"* Nearly everybody helps somebody who just started, with what they do not need themselves, from the bank if they have to. A trade request is accepted at once.
- *"where do i mine coal"*, *"what lvl r u"*, *"y do u need so many logs"*
- *"lets hunt dragons"* They bring a shield against dragonfire, from the bank or from the Duke of Lumbridge, or tell you that they have none.
- *"please trade me for ur share of the loot"* They keep count of what they picked up while you were fighting together, and divide it by worth. What can not be divided they make up for in coins, as far as they have those.
- *"what were we talking about"*, *"still up for those dragons?"* Also tomorrow, see below.

They know that they are computer players and say so when you ask. They can say no. A level 80 has better things to do than kill chickens, and nobody follows a stranger with a skull into level 40 Wilderness.

You do not have to say a name every time. Whoever you are talking with answers, or else your team, or else whoever is closest. Say a name to talk to somebody else, or whisper to them from anywhere.

## What they know and remember

With every thought the language model gets to read who it is (name, story, way of typing, goal), all its levels, what it carries, wears and has in the bank, what it is doing, who is around and with whom it is teamed up for what. On top of that:

| | How long | Survives a restart |
| --- | --- | --- |
| What happened around them, word for word | The last 16 things of the last 15 minutes | Yes |
| What you and they said to each other | The last 40 lines, of which 16 are read at a time | Yes |
| Notes about you, which they write themselves when a conversation is over: plans, promises, what you are after | The last 16 | Yes |
| How much they like you, your friendship, what they gave you | Fades slowly | Yes |
| Things they did: levels, deaths, trips with others | The last 30, of which 4 are read at a time | Yes |
| What you picked up together, and who had their share | Two days | Yes |
| Levels, items, quests, place in the world | For good | Yes |
| What they were doing, your team and your plan | Until it is done | Yes. They wait a quarter of an hour for you to come back |

After a restart the same people are around as before, where they were, and go on with what they were doing. Only the count of an errand ("get me 100 coal") starts over.

Stopping the server with Ctrl+C saves everything. When it is killed or the power goes out, they lose at most five minutes of play, and about fifteen seconds of what they talked about with you.

A bot that logs out by itself at the end of its day says goodbye first. That ends the team, but it remembers you and the plan. Those who know you come online first when the server starts and when you log in.

All of this is in `dataDir`: `accounts/<name>.sav` is a regular save file, `accounts/<name>.json` is what they remember. Read it to see what somebody thinks of you.

## How it works

Like a central and a peripheral nervous system. A player that is chopping trees is not "in the script": it is somebody whose body is chopping trees while they look around, listen and think.

```
  world ──▶ senses ──▶ reflexes ─────────────────────▶ hands ──▶ world
                │      (eat, continue, run)               ▲
                ▼                                         │
            attention ──▶ faculties ──▶ mind ─────────────┘
           (do I notice?)     │  ▲     (interrupt stack)
                              ▼  │
                             cortex ──▶ mouth ──▶ world
                        (language model)
```

**Peripheral: every tick, without language model.** `nervous/Senses` turns what the server sends to the client into stimuli: chat, damage, somebody who shows up, a drop, a death. `Reflexes` act at once. `Attention` decides what gets noticed at all: people who are busy miss things. Walking, banking, fighting and skilling are plain code (`skills/`, `life/activities/`, `party/`).

**Central: every now and then, when there is a reason.** `cortex/Cortex` describes the situation to the language model, which answers with a line to say, or by calling tools: `do`, `team_up`, `trade`, `give`, ... The body never waits for a thought: it goes on, or stands still for a moment when somebody talks to it. When the answer arrives, the mind changes course.

**A conversation** is a real one: every line is a turn in a chat with the model, which only gets something added to it (`cortex/Dialogue`). What the model writes is what they say. Small models are good at "sure, il help u" and bad at doing it, so after an agreement they get a short list of things to do and only have to pick a number (`cortex/menu`).

**What they do not say.** Every line is checked before it is typed. Not said is what they said before in other words (`cortex/echo`), fear of a monster that can not hurt them and levels that they do not have (`cortex/sense`, `lore/danger`), that they are human, and what the game would censor. They get another try, and if nothing comes of that, somebody who is waiting gets a plain "not sure tbh". The same goes for a model that fails or says nothing: a question is never left without an answer as long as there is a model. Remarks that nobody asked for need something to be about, and stop when nobody responds.

**Interrupts.** Everything a player does is a generator (`nervous/Flow`) that hands back control at every step. `nervous/Mind` keeps them on a stack, by priority. When something more important comes up it runs first and what was going on continues afterwards; it is told that it was disturbed, so that it looks around before clicking on. From low to high: life, curiosity, social, trade, party, event, danger, death.

### Playing by the rules

A bot is a `NetworkPlayer` with a socket that goes nowhere. It only knows what the server has sent to its client, and can only act by sending the packets a client can send. These go through the same handlers and the same content scripts as everybody else's, so there is no way to cheat and nothing in the content has to know about them.

### Why in the engine, and not with rs-sdk?

[rs-sdk](https://github.com/jwgmeligmeyling/rs-sdk) is a great way to have an agent play one account, on any server. For a world full of company it is the wrong side of the wire:

| | rs-sdk | Engine |
| --- | --- | --- |
| One player costs | A client process or browser tab, a gateway connection and a script | A few objects, about 0.3 ms per tick |
| Sees | Snapshots of the client state, a moment later | Every message, in the tick in which it is sent |
| Acts | A tick or more later, and has to find out whether it worked | In the same tick, through the same handlers |
| Interrupts | On top of promises | Built into every step |
| Setup | Every account is a program to start and keep alive | One setting |

The nervous system is a good idea there as well, so rs-sdk got its own version of it for its scripts.

## Working on it

| Folder | |
| --- | --- |
| `body/` | Eyes, hands, legs, mouth and pack: everything a player can see and do |
| `nervous/` | Senses, reflexes, attention, and the mind with its interrupts |
| `cortex/` | What the language model gets to read, and the tools it can use |
| `llm/` | Providers, and the queue that shares one model between everybody |
| `life/` | Activities, and what happens to a player along the way |
| `skills/` | Things that several activities need: banking, shopping, trading, fighting |
| `party/` | Playing together |
| `persona/` | Who they are: names, characters, levels, belongings |
| `atlas/`, `lore/`, `nav/` | Knowledge: places, prices, requirements, routes |

A new activity is an object in `life/activities/`, a new tool for the language model one in `cortex/tools/`. Both have an index to add them to.

The lab plays scenarios in a world without clients, as fast as the processor allows:

```sh
npm run bots:check                  # everything
npm run bots:check party events     # some of it
npm run bots:talk "hey wats up"     # one conversation with the language model that has been set up
npm run bots:talk "im saving for a rune plate" /restart "what was i saving for?"
npm run bots:soak                   # a full world for an hour of game time: speed, exceptions, who gets stuck
npm run bots:census                 # who lives here
```
