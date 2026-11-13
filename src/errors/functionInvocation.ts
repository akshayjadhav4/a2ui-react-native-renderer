export class A2UIFunctionInvocationError extends Error {
  readonly functionName: string;

  constructor(functionName: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "A2UIFunctionInvocationError";
    this.functionName = functionName;
  }
}

export function isA2UIFunctionInvocationError(
  value: unknown,
): value is A2UIFunctionInvocationError {
  return value instanceof A2UIFunctionInvocationError;
}
