"use client";

type Props = {
  name: string;
  label: string;
  value?: string;
};

/** Filtre « renseigné / vide » sur un champ ; la recherche se relance dès qu'on change de choix. */
export default function PresenceSelect({ name, label, value }: Props) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <select
        id={name}
        name={name}
        defaultValue={value ?? ""}
        className={`input ${value ? "border-brand bg-indigo-50" : ""}`}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        <option value="">Tous</option>
        <option value="filled">Renseigné</option>
        <option value="empty">Vide</option>
      </select>
    </div>
  );
}
