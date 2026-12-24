# X++ Playground

Write X++ in the browser and see the result. No Dynamics 365 environment, no login, no server.

> This is a learning tool. It is not Microsoft's compiler and not affiliated with Microsoft. Code that runs here must still be compiled in F&O.

The project is being built. [PROGRESS.md](PROGRESS.md) says what works today.

## Run it

```bash
npm install
npm run dev
```

## Where the expected results come from

`tests/conformance/conformance.txt` holds 817 X++ snippets with the results of the real compiler. It is part of [MXTXppInterpreter](https://github.com/milnet92/MXTXppInterpreter) by Oriol Ribes Amenós, under the MIT License ([copy](tests/conformance/LICENSE-MXTXppInterpreter)).

## License

[MIT](LICENSE)
