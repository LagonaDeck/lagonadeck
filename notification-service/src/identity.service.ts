import { HttpException, Injectable } from '@nestjs/common';

@Injectable()
export class IdentityService {
  // Lue à chaque fois : un membre retiré d'une organisation ne voit plus ses
  // notifications.
  async organizationIds(userId: string): Promise<string[]> {
    const response = await fetch(
      `${process.env.IDENTITY_SERVICE_URL}/api/organizations`,
      {
        headers: {
          'x-internal-token': process.env.INTERNAL_TOKEN!,
          'x-user-id': userId,
        },
        signal: AbortSignal.timeout(5000),
      },
    );
    const payload = (await response.json()) as { id: string }[];
    if (!response.ok) {
      throw new HttpException(payload, response.status);
    }
    return payload.map(({ id }) => id);
  }
}
