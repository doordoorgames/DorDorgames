// Room codes are exactly five digits. They are always handled as strings so a
// leading zero ("04217") is never lost.

export const ROOM_CODE_LENGTH = 5;

/** Keep digits only (Arabic-Indic digits are converted), at most five. */
export function normalizeRoomCode(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, "")
    .slice(0, ROOM_CODE_LENGTH);
}

export function isValidRoomCode(value: string): boolean {
  return /^\d{5}$/.test(value);
}

/** Shows a room code with clear space between every digit. */
export function RoomCode({
  code,
  className = "",
}: {
  code: string;
  className?: string;
}) {
  const digits = String(code).split("");
  return (
    <span className={`dd-code ${className}`.trim()} dir="ltr">
      <span className="sr-only">{digits.join(" ")}</span>
      {digits.map((digit, index) => (
        <span key={index} aria-hidden="true">
          {digit}
        </span>
      ))}
    </span>
  );
}
