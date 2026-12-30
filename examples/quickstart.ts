import { createMahder } from "../src/index.js";

const memory = createMahder();

await memory.add({ userId: "u1", content: "User: I just moved to Berlin." });
const hits = await memory.search({ userId: "u1", query: "Where does the user live?" });
console.log(hits[0]?.memory.content);

await memory.close();
