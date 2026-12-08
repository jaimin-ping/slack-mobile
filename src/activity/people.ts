import { useEffect, useState } from 'react';
import { api, User } from '../api';
import { getMembers } from '../workspaceData';

/**
 * The people of a workspace (to tell, to pick). The Home screen has them ready; opened without it (a push, a link) they come from
 * the server instead, only for this screen (nothing global changes).
 */
export function usePeople(slug: string): User[] {
  const [people, setPeople] = useState<User[]>(() => getMembers());

  useEffect(() => {
    if (people.length > 0) return;

    let current = true;

    api<{ members: User[] }>(`/w/${slug}`)
      .then((result) => current && setPeople(result.members))
      .catch(() => {});

    return () => {
      current = false;
    };
  }, [slug, people.length]);

  return people;
}