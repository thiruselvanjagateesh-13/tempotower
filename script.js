"use strict";

const canvas = document.querySelector("#game");
const ctx = canvas.getContext("2d");
const loading = document.querySelector("#loading");

function drawSetupScreen() {
  const gradient = ctx.createLinearGradient(0, 0, 960, 640);
  gradient.addColorStop(0, "#101933");
  gradient.addColorStop(1, "#090d1b");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#eef2ff";
  ctx.font = "700 42px 'Space Grotesk', sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("TEMPO TOWER", canvas.width / 2, canvas.height / 2);
  ctx.fillStyle = "#8b9ac7";
  ctx.font = "14px 'DM Mono', monospace";
  ctx.fillText("G0372  ·  CLIMB TO THE BEAT", canvas.width / 2, canvas.height / 2 + 32);
}

drawSetupScreen();
loading.remove();
