<template>
  <AppHeading>
    {{ t('accountPage.loginDetail') }}
  </AppHeading>

  <AppButton
    v-if="!showForm"
    variant="primaryOutlined"
    :icon="faKey"
    @click="
      showForm = true;
      saved = false;
    "
  >
    {{ t('actions.changePassword') }}
  </AppButton>

  <AppApiForm
    v-else
    :success-text="t('accountPage.savedPassword')"
    :button-text="t('actions.changePassword')"
    :reset-button-text="t('form.cancel')"
    :error-text="{
      [LOGIN_CODES.LOGIN_FAILED]: t('form.errors.currentPassword.invalid'),
    }"
    @submit="handleFormSubmit"
    @reset="showForm = false"
  >
    <div v-if="hasPassword" class="mb-4">
      <AppInput
        v-model="currentPassword"
        type="password"
        name="currentPassword"
        autocomplete="current-password"
        required
        :label="t('form.currentPassword')"
      />
    </div>
    <div class="mb-4">
      <AppInput
        v-model="password"
        type="password"
        name="password"
        autocomplete="new-password"
        required
        :label="t('form.newPassword')"
        :info-message="t('form.passwordInfo')"
      />
    </div>
    <div class="mb-4">
      <AppInput
        v-model="confirmPassword"
        type="password"
        name="confirmPassword"
        autocomplete="new-password"
        required
        :same-as="password"
        :label="t('form.newPasswordConfirm')"
      />
    </div>
  </AppApiForm>
</template>
<script lang="ts" setup>
import { LOGIN_CODES } from '@beabee/beabee-common';
import { AppButton, AppHeading, AppInput } from '@beabee/vue';

import { faKey } from '@fortawesome/free-solid-svg-icons';
import { onBeforeMount, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import AppApiForm from '#components/forms/AppApiForm.vue';
import { currentUser } from '#store';
import { client } from '#utils/api';

const { t } = useI18n();

const showForm = ref(false);
const saved = ref(false);
const password = ref('');
const confirmPassword = ref('');
const currentPassword = ref('');
// A snapshot, as a failed attempt answers 401, which clears currentUser
const hasPassword = ref(!!currentUser.value?.hasPassword);

async function handleFormSubmit() {
  await client.contact.update('me', {
    password: password.value,
    ...(hasPassword.value && { currentPassword: currentPassword.value }),
  });
  hasPassword.value = true;
  saved.value = true;
  showForm.value = false;
}

onBeforeMount(() => {
  saved.value = false;
  showForm.value = false;
  password.value = '';
  confirmPassword.value = '';
  currentPassword.value = '';
});
</script>
