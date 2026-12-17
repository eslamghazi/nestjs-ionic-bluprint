module.exports = {
  apps: [
    {
      name: 'app-server',
      cwd: __dirname + '/../server',
      script: 'dist/main.js',
      node_args: '--env-file=../.env',
      env: { NODE_ENV: 'production' },
      max_memory_restart: '600M',
    },
  ],
};
