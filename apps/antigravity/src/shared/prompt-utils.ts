export interface BinaryPromptInfo {
  isBinary: boolean;
  defaultChoice: 'yes' | 'no' | null;
}

const BINARY_PROMPT_RE = /[[(]\s*([yY])\s*\/\s*([nN])\s*[\])]/;

/**
 * Detects binary confirmation prompts such as [y/n], [Y/n], [y/N], (y/n), (Y/n), (y/N).
 */
export function detectBinaryPrompt(promptText: string | null | undefined): BinaryPromptInfo {
  if (!promptText || typeof promptText !== 'string') {
    return { isBinary: false, defaultChoice: null };
  }
  const match = BINARY_PROMPT_RE.exec(promptText);
  if (!match || !match[1] || !match[2]) {
    return { isBinary: false, defaultChoice: null };
  }
  const yesUpper = match[1] === 'Y';
  const noUpper = match[2] === 'N';
  let defaultChoice: 'yes' | 'no' | null = null;
  if (yesUpper && !noUpper) defaultChoice = 'yes';
  else if (noUpper && !yesUpper) defaultChoice = 'no';
  return { isBinary: true, defaultChoice };
}
