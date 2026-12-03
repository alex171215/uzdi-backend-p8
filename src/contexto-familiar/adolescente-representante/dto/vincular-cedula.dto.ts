import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsString, Min } from 'class-validator';

export class VincularCedulaDto {
  @ApiProperty({ example: 1 }) @IsInt() @Min(1) adlc_id: number;
  @ApiProperty({ example: 1 }) @IsInt() @Min(1) tprt_id: number;
  @ApiProperty({ example: '1801234567' }) @IsString() cedula: string;
}
