import { Fragment, useState } from "react";
import { getGameByRoute } from "@/games-config";
import { GAME_SYNOPSES } from "@/game-synopses";
import { posterSrc } from "@/poster-thumbs";

export interface PickerGame {
  id: string;
  route?: string | null;
  title: string;
  titleAr?: string | null;
}

interface GamePickerProps {
  games: PickerGame[];
  selectedId?: string | null;
  onPick: (id: string) => void;
  ar: boolean;
  disabled?: boolean;
}

/**
 * "أي لعبة تبي؟" — the original game posters in a two-column grid
 * (right-to-left in Arabic). Tapping a poster picks the game and opens its
 * short synopsis directly under that poster's row.
 */
export function GamePicker({ games, selectedId, onPick, ar, disabled }: GamePickerProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const t = (en: string, arabic: string) => (ar ? arabic : en);

  const rows: PickerGame[][] = [];
  for (let i = 0; i < games.length; i += 2) rows.push(games.slice(i, i + 2));

  return (
    <section className="dd-picker" aria-labelledby="dd-picker-title">
      <h2 id="dd-picker-title" className="dd-picker-title">
        {t("Which game do you want?", "أي لعبة تبي؟")}
      </h2>
      <div className="dd-picker-grid" dir={ar ? "rtl" : "ltr"}>
        {rows.map((row, rowIndex) => {
          const openIndex = row.findIndex((game) => game.id === openId);
          const openGame = openIndex >= 0 ? row[openIndex] : undefined;
          return (
            <Fragment key={rowIndex}>
              {row.map((game) => {
                const config = game.route ? getGameByRoute(game.route) : undefined;
                const title = ar ? game.titleAr || game.title : game.title;
                const selected = selectedId === game.id;
                return (
                  <button
                    key={game.id}
                    type="button"
                    className={[
                      "dd-poster",
                      selected ? "is-selected" : "",
                      selectedId && !selected ? "is-dim" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    aria-label={title}
                    aria-pressed={selected}
                    aria-expanded={openId === game.id}
                    aria-controls={`dd-synopsis-${game.id}`}
                    disabled={disabled}
                    onClick={() => {
                      setOpenId((current) => (current === game.id ? null : game.id));
                      onPick(game.id);
                    }}
                  >
                    <img
                      src={posterSrc(config?.imageUrl)}
                      alt=""
                      width={480}
                      height={720}
                      loading="lazy"
                      decoding="async"
                    />
                  </button>
                );
              })}
              {openGame && (
                <Synopsis
                  game={openGame}
                  column={openIndex}
                  ar={ar}
                />
              )}
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}

function Synopsis({ game, column, ar }: { game: PickerGame; column: number; ar: boolean }) {
  const config = game.route ? getGameByRoute(game.route) : undefined;
  const synopsis = GAME_SYNOPSES[config?.id ?? game.id];
  const pick = (value: { ar: string; en: string }) => (ar ? value.ar : value.en);
  const title = ar ? game.titleAr || game.title : game.title;

  return (
    <div
      id={`dd-synopsis-${game.id}`}
      className="dd-synopsis"
      data-column={column}
      role="region"
      aria-label={title}
    >
      {synopsis ? (
        <>
          {synopsis.lead && <p className="dd-synopsis-lead">{pick(synopsis.lead)}</p>}
          <p>{pick(synopsis.body)}</p>
          {synopsis.warning && (
            <p className="dd-synopsis-warning">
              <strong>{pick(synopsis.warning.label)}</strong> {pick(synopsis.warning.text)}
            </p>
          )}
        </>
      ) : (
        <p>{title}</p>
      )}
    </div>
  );
}
