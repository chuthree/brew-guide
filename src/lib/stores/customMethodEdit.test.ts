import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { bindDexieRepositories } from '@/lib/data/dexieRuntime';
import { customMethodRepository } from '@/lib/data/repositories';
import { saveCustomMethod, useCustomMethodStore } from './customMethodStore';

const equipmentId = 'equipment';
const method = {
  id: 'one',
  name: 'Original',
  params: {
    coffee: '15g',
    water: '225g',
    ratio: '1:15',
    grindSize: '中',
    temp: '93°C',
    stages: [],
  },
};
beforeEach(() => bindDexieRepositories());
afterEach(async () => {
  await customMethodRepository.delete(equipmentId);
  useCustomMethodStore.setState({ methodsByEquipment: {}, initialized: false });
});

it.each(['updated', 'deleted'])(
  'keeps a remotely %s recipe intact on stale save',
  async change => {
    const remote = change === 'updated' ? [{ ...method, name: 'Remote' }] : [];
    useCustomMethodStore.setState({
      methodsByEquipment: { [equipmentId]: [method] },
    });
    await customMethodRepository.save({ equipmentId, methods: remote });
    await expect(
      saveCustomMethod({ ...method, name: 'My draft' }, equipmentId, {}, method)
    ).rejects.toThrow('记录已被其他操作更新');
    expect((await customMethodRepository.get(equipmentId))?.methods).toEqual(
      remote
    );
  }
);

it('saves an older recipe without an ID and preserves a newly synced sibling', async () => {
  await customMethodRepository.save({
    equipmentId,
    methods: [{ ...method, id: undefined }],
  });
  const [opened] = await useCustomMethodStore
    .getState()
    .loadMethodsForEquipment(equipmentId);
  const stored = await customMethodRepository.get(equipmentId);
  const sibling = { ...method, id: 'second', name: 'Remote addition' };
  await customMethodRepository.save({
    equipmentId,
    methods: [...stored!.methods, sibling],
  });
  await saveCustomMethod(
    { ...opened, name: 'My edit' },
    equipmentId,
    {},
    opened
  );
  expect((await customMethodRepository.get(equipmentId))?.methods).toEqual([
    expect.objectContaining({ id: opened.id, name: 'My edit' }),
    sibling,
  ]);
});
