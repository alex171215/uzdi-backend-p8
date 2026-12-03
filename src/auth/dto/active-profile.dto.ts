import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

export class ActiveProfileDto {
  @ApiProperty({ example: 4 })
  @IsInt()
  @Min(1)
  prfl_id: number;
}
