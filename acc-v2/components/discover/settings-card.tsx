import { saveDiscovery } from "@/app/discover/actions";
import { getDiscoverySettings } from "@/lib/discover";
import { xSearchStatus } from "@/lib/xsearch";
import { SubmitButton } from "./submit-button";

function NumberField({ name, label, value, hint }: { name: string; label: string; value: number; hint: string }) {
  return (
    <div className="field">
      <label htmlFor={`discovery-${name}`}>{label}</label>
      <input id={`discovery-${name}`} className="input" name={name} type="number" min={0} step={1} defaultValue={value} />
      <span className="hint">{hint}</span>
    </div>
  );
}

/** Discovery filters and the X key status. Mounted on Settings. */
export function DiscoverySettingsCard() {
  const settings = getDiscoverySettings();
  const searchOn = xSearchStatus().on;

  return (
    <form action={saveDiscovery} className="card">
      <div className="row-between">
        <h2 className="card-title">Discover</h2>
        <span className={searchOn ? "pill pill-good" : "pill"}>{searchOn ? "X search on" : "X search off"}</span>
      </div>
      <p className="hint">
        {searchOn
          ? "Scan now searches X for recent posts on your topics and keeps the ones that pass these filters."
          : "To scan X, add X_BEARER_TOKEN to .env and restart ACC. Pasting post links works without it."}
      </p>

      <div className="grid-3">
        <NumberField name="minFollowers" label="Fewest followers" value={settings.minFollowers} hint="Skip smaller authors." />
        <NumberField
          name="maxFollowers"
          label="Most followers"
          value={settings.maxFollowers}
          hint="Replies get lost under huge accounts."
        />
        <NumberField name="minLikes" label="Fewest likes" value={settings.minLikes} hint="Skip posts nobody noticed." />
      </div>

      <div className="field">
        <label htmlFor="discovery-exclude">Skip posts with these words</label>
        <input
          id="discovery-exclude"
          className="input"
          name="exclude"
          defaultValue={settings.exclude.join(", ")}
          placeholder="giveaway, airdrop"
        />
        <span className="hint">Separate with commas.</span>
      </div>

      <div className="field">
        <label htmlFor="discovery-lang">Language</label>
        <input
          id="discovery-lang"
          className="input"
          name="lang"
          defaultValue={settings.lang}
          placeholder="en"
          maxLength={8}
          style={{ maxWidth: 120 }}
        />
        <span className="hint">A two-letter code such as en, de or es. Leave empty for any language.</span>
      </div>

      <div>
        <SubmitButton label="Save" pendingLabel="Saving..." className="btn btn-primary" />
      </div>
    </form>
  );
}
