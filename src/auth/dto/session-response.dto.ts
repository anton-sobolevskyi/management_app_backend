import { ApiProperty } from '@nestjs/swagger';

export class SessionResponseDto {
  @ApiProperty({ description: 'Opaque session id (refresh-token row id)' })
  id!: string;

  @ApiProperty({ description: 'When the session was created' })
  createdAt!: Date;

  @ApiProperty({ description: 'When the refresh token expires' })
  expiresAt!: Date;

  @ApiProperty({
    description:
      'True when this is the session that issued the current request (best-effort: matched by the refresh cookie when present)',
    required: false,
  })
  current?: boolean;
}
