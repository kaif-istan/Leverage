import { registerAs } from '@nestjs/config'
import { readAccessPolicy } from '../modules/access/access-policy'

export default registerAs('access', () => readAccessPolicy(process.env))
