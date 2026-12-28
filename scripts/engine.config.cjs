// pm2 settings for the engine. Keys are read from files on the server.
module.exports = {
  apps: [{
    name: "peephole", script: "server/index.mjs", cwd: `${__dirname}/..`,
    interpreter: process.env.PEEPHOLE_NODE || "node",
    node_args: "--max-old-space-size=160", max_memory_restart: "260M",
    env: { PORT: "8092", HOST: "127.0.0.1", TRUST_PROXY: "1" },
  }],
};
