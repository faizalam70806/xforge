// expected.txt comes from .NET 8. F&O runs on the .NET Framework 4, and these are the points where that one is different.
// Source: learn.microsoft.com/en-us/dotnet/core/compatibility and the reference of each method.
export const FRAMEWORK: [reason: string, lines: RegExp][] = [
  ['Remove at the end of a text is an error in the .NET Framework.', /"Hello"\.Remove\(5\)$/],
  ['The .NET Framework is on Windows, where a new line has two characters.', /AppendLine|WriteLine\(|new System\.Exception\("b"\)\)$|ObjectDisposedException\("x"\)/],
  ['N without a number of places has two of them in en-US of Windows.', /ToString\("N"\)$/],
  ['A double has 15 digits in a text there.', /Parse\("(?:123456789012345680000|1e15)"\)\.ToString|::(?:Sqrt\(2d|Exp\(1d|Sin|Cos|Atan2)|NextDouble/],
  ['.NET 8 on Linux writes another kind of blank in front of AM.', /^new System\.DateTime\(2024, 2, 29\)\.ToString\(\)$/],
  ['The exception for a wrong pattern has no type of its own there.', /IsMatch\("a", "[([*]"\)|Regex\("\("\)/],
  ['The name of the parameter stands in a line of its own there.', /new System\.Argument(?:Null)?Exception\(.*\.Message$/],
];
// The playground stops here, because the result depends on Windows or is not written yet.
export const STOPS = /ToString\("P1?"\)$|Exp\(1000d\)$|\.ToString\("[gG]"\)$/;
