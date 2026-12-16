"use strict";

module.exports = async function printBanner(settings, chalk) {
  const banner = [
    "   ██╗      █████╗ ██████╗ ███████╗██╗   ██╗███████╗",
    "   ██║     ██╔══██╗██╔══██╗██╔════╝██║   ██║██╔════╝",
    "   ██║     ███████║██████╔╝███████╗██║   ██║███████╗",
    "   ██║     ██╔══██║██╔═══╝ ╚════██║██║   ██║╚════██║",
    "   ███████╗██║  ██║██║     ███████║╚██████╔╝███████║",
    "   ╚══════╝╚═╝  ╚═╝╚═╝     ╚══════╝ ╚═════╝ ╚══════╝"
  ];

  const rows = [
    { label: "VERSION", value: settings.version, color: chalk.green },
    { label: "THEME", value: settings.defaulttheme, color: chalk.blue },
    { label: "DASHBOARD", value: settings.api.client.oauth2.link + "/", color: chalk.cyan }
  ];

  const labelWidth = Math.max(...rows.map((row) => row.label.length)) + 2;
  const contentWidth = Math.max(
    "LAPSUS CLIENT is online".length,
    ...rows.map((row) => labelWidth + row.value.length)
  );
  const bar = chalk.gray("  " + "─".repeat(contentWidth + 2));

  const info = [
    "",
    bar,
    chalk.gray("  ") + chalk.green("● ") + chalk.bold.white("LAPSUS CLIENT") + chalk.gray(" is online"),
    bar,
    ...rows.map((row) => chalk.gray("  ") + row.color(row.label.padEnd(labelWidth)) + chalk.white(row.value)),
    bar,
    ""
  ];

  if (settings.defaulttheme !== 'lapsus' && settings.defaulttheme !== 'lapsusv2' && settings.defaulttheme !== 'pylex') {
    info.push(
      chalk.gray("  ") + chalk.yellow("▲ ") + chalk.yellow.bold("UNOFFICIAL THEME") + chalk.white(" - custom themes may expose you to bugs and vulnerabilities."),
      chalk.gray("  ") + chalk.white("  Stick to the official ") + chalk.underline("lapsus") + chalk.white(" / ") + chalk.underline("lapsusv2") + chalk.white(" themes, or a theme provided by Lapsus."),
      ""
    );
  }

  const height = banner.length;
  const width = Math.max(...banner.map((line) => line.length));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const palette = {
    white: chalk.hex("#FFFFFF"),
    black: chalk.hex("#000000")
  };

  const gradientFrom = "#7A53D4";
  const gradientTo = "#B2249C";

  const hexToRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgbToHex = (rgb) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const mixRgb = (a, b, t) => a.map((v, idx) => v + (b[idx] - v) * t);

  const from = hexToRgb(gradientFrom);
  const to = hexToRgb(gradientTo);
  const white = [255, 255, 255];

  const columns = [];
  for (let i = 0; i <= width; i++) {
    const t = width > 1 ? i / (width - 1) : 0;
    const bgHex = rgbToHex(mixRgb(from, to, t));
    const settledHex = rgbToHex(t < 0.5 ? mixRgb(white, from, t / 0.5) : mixRgb(from, to, (t - 0.5) / 0.5));
    columns[i] = {
      hex: bgHex,
      color: chalk.hex(bgHex),
      dim: chalk.hex(bgHex).dim,
      settled: chalk.hex(settledHex)
    };
  }

  const render = (beam) => banner.map((line) => {
    let frame = "";
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === " ") { frame += " "; continue; }
      const column = columns[i] || columns[width];
      if (beam === null) { frame += column.settled.bold(char); continue; }
      const distance = Math.abs(i - beam);
      if (distance === 0) frame += palette.black.bgHex(column.hex).bold(char);
      else if (distance === 1) frame += column.color.bold(char);
      else if (distance === 2) frame += palette.white.bold(char);
      else if (distance === 3) frame += palette.white(char);
      else if (distance <= 6) frame += column.color(char);
      else frame += column.dim(char);
    }
    return "  " + frame;
  }).join("\n");

  let firstFrame = true;
  const draw = (frame) => {
    if (!firstFrame) process.stdout.write(`\x1b[${height}A`);
    firstFrame = false;
    frame.split("\n").forEach((line) => process.stdout.write("\x1b[2K" + line + "\n"));
  };

  process.stdout.write("\x1b[?25l");
  try {
    for (let pass = 0; pass < 3; pass++) {
      for (let beam = -6; beam <= width + 6; beam++) {
        draw(render(beam));
        await sleep(pass === 0 ? 18 : 10);
      }
    }
    draw(render(null));
    await sleep(120);
  } finally {
    process.stdout.write("\x1b[?25h");
  }

  process.stdout.write("\n");
  info.forEach((line) => console.log(line));
};
