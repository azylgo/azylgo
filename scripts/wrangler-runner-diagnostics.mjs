// Capture only bounded tool-startup diagnostics; never record raw Wrangler logs.
export function observeWranglerRunner(child) {
  let output = "";
  let spawnFailed = false;
  const capture = (chunk) => { output = (output + String(chunk)).slice(-16_384); };
  child.stdout?.on("data", capture);
  child.stderr?.on("data", capture);
  child.on("error", () => { spawnFailed = true; });
  return () => {
    let safe = output.replace(/\x1b\[[0-9;]*m/g, "");
    for (const [name, value] of Object.entries(process.env)) {
      if (/TOKEN|SECRET|PASSWORD|API_KEY|AUTH_KEY/i.test(name) && value && value.length >= 4) {
        safe = safe.split(value).join("[redacted]");
      }
    }
    safe = safe.replace(/https?:\/\/\S+/g, "[url]")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
      .replace(/[A-Za-z0-9_+/=-]{80,}/g, "[long-value]");
    return { exitCode: child.exitCode, spawnFailed, startupDiagnostic: safe.slice(-2_000) };
  };
}
