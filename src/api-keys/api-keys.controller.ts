import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  UseGuards,
  HttpCode,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiKeysService } from './api-keys.service';
import { CreateApiKeyDto } from './dto/create-api-key.dto';
import { ApiKeyResponseDto } from './dto/api-key-response.dto';

@ApiTags('api-keys')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('users/me/api-keys')
export class ApiKeysController {
  constructor(private apiKeys: ApiKeysService) {}

  @ApiOperation({
    summary: 'List my API keys',
    description: 'Revoked keys are omitted. The full secret is never listed.',
  })
  @ApiResponse({ status: 200, type: [ApiKeyResponseDto] })
  @Get()
  findAll(@CurrentUser('userId') userId: string): Promise<ApiKeyResponseDto[]> {
    return this.apiKeys.findAll(userId);
  }

  @ApiOperation({
    summary: 'Create an API key',
    description:
      'Returns the full key once in the `key` field. Store it securely; it cannot be retrieved again.',
  })
  @ApiResponse({ status: 201, type: ApiKeyResponseDto })
  @Post()
  create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateApiKeyDto,
  ): Promise<ApiKeyResponseDto> {
    return this.apiKeys.create(userId, dto);
  }

  @ApiOperation({ summary: 'Revoke an API key' })
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @Delete(':id')
  async revoke(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.apiKeys.revoke(userId, id);
  }
}
