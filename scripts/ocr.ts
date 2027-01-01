import { spawn } from "node:child_process";

/**
 * @brief Read printed text from a sample image with Tesseract.
 * @param imagePath Path to the image
 */
export async function ocrImage(imagePath: string): Promise<string>
{
  const output = await runTesseract(imagePath);
  return output.replace(/\r/g, "").trim();
}

/**
 * @brief Run Tesseract and return its standard output.
 * @param imagePath Path to the image
 */
function runTesseract(imagePath: string): Promise<string>
{
  return new Promise((resolve, reject) =>
  {
    const child = spawn("tesseract", [imagePath, "stdout", "-l", "eng"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) =>
    {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) =>
    {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) =>
    {
      reject(error);
    });
    child.on("close", (code) =>
    {
      if (code !== 0)
      {
        reject(new Error(stderr.trim() || `tesseract exited with ${code}`));
        return;
      }
      resolve(stdout);
    });
  });
}
