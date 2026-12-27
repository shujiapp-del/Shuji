// Por qué se sugiere a alguien: gente en común o un grupo compartido.
export function suggestionReason(s) {
  if (s.invitedYou) return 'Te ha invitado';
  if (s.mutualFollows > 0) {
    const extra = s.mutualFollows - 1;
    return `${s.sampleMutual ?? 'Alguien que sigues'}${extra > 0 ? ` y ${extra} más` : ''} ${s.mutualFollows === 1 ? 'sigue' : 'siguen'} a esta persona`;
  }
  if (s.sharedGroups > 0) {
    const extra = s.sharedGroups - 1;
    return `También está en ${s.sampleGroup ?? 'un grupo tuyo'}${extra > 0 ? ` y ${extra} más` : ''}`;
  }
  return '';
}
