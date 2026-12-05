export class A2UIFunctionInvocationError extends Error {
  readonly functionName: string;

  constructor(functionName: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "A2UIFunctionInvocationError";
    this.functionName = functionName;
  }
}

export class A2UIPendingFunctionCall extends Error {
  constructor(readonly start: () => Promise<void>) {
    super("A2UI function response is pending");
  }
}

export class A2UIAgentFunctionError extends A2UIFunctionInvocationError {}

export function isA2UIFunctionInvocationError(
  value: unknown,
): value is A2UIFunctionInvocationError {
  return value instanceof A2UIFunctionInvocationError;
}
