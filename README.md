<div align="center">
    <h1>Lost City - January 17, 2005</h1>
</div>

> [!NOTE]
> Learn about our history and ethos on our forum: https://lostcity.rs/t/faq-what-is-lost-city/16

Reverse-engineered engine code designed to accurately simulate the cycle behaviors of early RS2. Contains the necessary data tools and compatible network protocol.

Game data is in the [Content](https://github.com/LostCityRS/Content) repository.

The project organizes historical versions into branches. You will need matching engine and content branches together to run the project.

## Getting Started

The [Server](https://github.com/LostCityRS/Server) repository will simplify setup for most users. Download that repository and follow the instructions there.

### Manual Setup

In absence of the [Server](https://github.com/LostCityRS/Server) scripts, download the specific engine and content repositories/branches you desire and extract them to the same parent folder.

```sh
git clone https://github.com/LostCityRS/Engine-TS -b 289 --single-branch engine
git clone https://github.com/LostCityRS/Content -b 289 --single-branch content
cd engine
npm run setup
```

\* *use `--single-branch` when you don't need to track the commit history of all versions*

This opens a page where you configure your world. Press **Save and start world** when you are done.

Next time, run `npm start` to start the world with the same settings. To change them, open [http://localhost:8898/setup](http://localhost:8898/setup) while the world is running, then restart it. Settings are kept in `data/config/world.json`.

### Computer players

The world is full of players that are run by the engine. They skill, fight, trade and chat like everybody else and can team up with you, with a language model of your choice as their mind. The setup page has a section to switch them on or off and to choose a model, for example one that runs on your own computer with [Ollama](https://ollama.com):

```sh
ollama pull qwen3:4b-instruct
```

[Read more about them in src/bots.](src/bots/README.md)

### Client

[Client-Java](https://github.com/LostCityRS/Client-Java) is available for all versions. This is a research project to decompile and understand the original code. It has minor fixes for OS and Java compatibility.

[Client-TS](https://github.com/LostCityRS/Client-TS) may be available depending on the version. This is a human-driven port of the original code to modern browsers. This gets prebuilt and included in this repository if available.

You can use the original obfuscated compiled applet from this time period with these arguments: `java -cp runescape.jar client 10 0 highmem members 32`  
Be aware it may have compatibility issues (that are addressed in the Client-Java repository).

## Dependencies

- [Node.js 24+](https://nodejs.org)

> [!TIP]
> If you're using VS Code (recommended), [we have an extension to install on the marketplace.](https://marketplace.visualstudio.com/items?itemName=2004scape.runescriptlanguage)

## Workflow

Content developers should run `npm start`. The server will watch for changes to scripts and configs, then automatically repack everything.

Engine developers should run `npm run dev`. This does what `npm start` does above, but also completely restarts the server when engine code has changed.

## License
This project is licensed under the [MIT License](https://opensource.org/licenses/MIT). See the [LICENSE](LICENSE) file for details.
