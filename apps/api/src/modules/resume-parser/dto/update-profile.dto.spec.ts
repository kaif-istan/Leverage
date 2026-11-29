import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { UpdateProfileDto } from './update-profile.dto'

const errorsFor = async (body: object) => {
  const errors = await validate(plainToInstance(UpdateProfileDto, body))
  return errors.map((e) => e.property)
}

describe('UpdateProfileDto', () => {
  it('accepts a valid partial update', async () => {
    await expect(
      errorsFor({
        name: 'Kaif',
        location: 'Hyderabad',
        summary: 'x',
        totalYoe: 2.1,
        skills: ['React'],
        technologies: [],
        targetRoles: ['SDE'],
        targetLocations: [],
        salaryMin: 1,
        salaryMax: 2,
        remotePreference: 'remote',
      }),
    ).resolves.toEqual([])
    await expect(errorsFor({})).resolves.toEqual([])
  })

  it('rejects invalid values', async () => {
    await expect(
      errorsFor({
        totalYoe: -1,
        skills: [1],
        remotePreference: 'mars',
        salaryMin: 1.5,
        name: 'x'.repeat(201),
      }),
    ).resolves.toEqual(
      expect.arrayContaining(['totalYoe', 'skills', 'remotePreference', 'salaryMin', 'name']),
    )
  })
})
