// Give your own agent the memory of a repository. Works with any framework that takes a name, a description and a
// JSON Schema. The last lines stand in for the model asking for a tool.   node agent-tools.mjs
import { open, tools } from "ctrlwhy";

const repo = await open(process.cwd());
const memory = tools(repo); // read-only; tools(repo, { write: true }) adds "remember" and "record_decision"

// What you send with the request, here in the shape chat completion APIs take:
const definitions = memory.map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } }));

// What you do when the model asks for one:
const answer = (name, args) => memory.find((tool) => tool.name === name).run(args);

console.log(definitions.map((d) => d.function.name).join(", "));
console.log(await answer("search", { query: process.argv[2] || "why" }));
