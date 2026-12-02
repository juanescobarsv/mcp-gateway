import console from "node:console";
import net from "node:net";
import process from "node:process";
import { setTimeout } from "node:timers";

const [host, port, slowMs] = process.argv.slice(2);
const delay = Number(slowMs);
let terminations = 0;

const server = net.createServer((client) => {
  const remote = net.connect(Number(port), host);
  let slow;
  client.on("data", (chunk) => {
    slow ??= chunk.includes("mcpgw_test_");
    if (slow) setTimeout(() => remote.write(chunk), delay);
    else remote.write(chunk);
  });
  remote.on("data", (chunk) => {
    if (chunk.includes("57P01")) terminations += 1;
    client.write(chunk);
  });
  client.on("close", () => setTimeout(() => remote.end(), slow ? delay : 0));
  remote.on("close", () => client.destroy());
  client.on("error", () => remote.destroy());
  remote.on("error", () => client.destroy());
});

server.listen(0, "127.0.0.1", () => {
  console.log(server.address().port);
});

process.stdin.on("data", () => console.log(`terminations ${terminations}`));
