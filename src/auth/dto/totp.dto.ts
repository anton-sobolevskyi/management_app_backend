import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, Length, MinLength } from 'class-validator';

export class TotpCodeDto {
  @ApiProperty({ example: '123456', description: '6-digit authenticator code' })
  @IsString()
  @Length(6, 6)
  code!: string;
}

export class TotpDisableDto {
  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6)
  code!: string;

  @ApiProperty({ description: 'Current account password' })
  @IsString()
  @MinLength(1)
  password!: string;
}

export class TotpVerifyLoginDto {
  @ApiProperty({ description: 'Short-lived token from the login response' })
  @IsString()
  @MinLength(10)
  tempToken!: string;

  @ApiProperty({
    example: '123456',
    description: '6-digit TOTP code **or** a recovery code (XXXX-XXXX-XXXX-XXXX)',
  })
  @IsString()
  @MinLength(6)
  @Length(6, 24)
  code!: string;
}

export class TotpSetupResponseDto {
  @ApiProperty({ description: 'Base32 secret to show / store as backup' })
  secret!: string;

  @ApiProperty({
    description: 'otpauth:// URI for QR code generation in the client',
  })
  otpauthUrl!: string;
}

export class TotpStatusResponseDto {
  @ApiProperty()
  enabled!: boolean;

  @ApiPropertyOptional({ nullable: true })
  enabledAt!: Date | null;

  @ApiProperty({ description: 'Unused recovery codes remaining' })
  recoveryCodesRemaining!: number;
}

export class TotpEnableResponseDto {
  @ApiProperty({
    type: [String],
    description:
      'One-time recovery codes. Store them securely – they are never shown again.',
  })
  recoveryCodes!: string[];
}
