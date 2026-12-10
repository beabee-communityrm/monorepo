<route lang="yaml">
name: adminMembershipBuilderJoinForm
meta:
  pageTitle: membershipBuilder.title
  role: admin
</route>

<template>
  <App2ColGrid class="mb-8">
    <template #col1>
      <p>{{ stepT('text') }}</p>
    </template>
  </App2ColGrid>
  <App2ColGrid v-if="joinContent && paymentContent" extended>
    <template #col1>
      <AppApiForm
        :button-text="t('form.saveChanges')"
        :success-text="t('form.saved')"
        @submit="handleUpdate"
      >
        <div class="mb-4">
          <AppInput
            v-model="joinContent.title"
            :label="stepT('formTitle')"
            required
          />
        </div>
        <AppRichTextEditor
          v-model="joinContent.subtitle"
          :label="stepT('formSubtitle')"
          class="mb-4"
        />

        <AppImageUpload
          v-model="validation.backgroundUrl.$model"
          :label="stepT('backgroundImage')"
          :width="1440"
          :height="810"
          class="mb-4"
          required
          :error-message="validation.backgroundUrl.$errors[0]?.$message"
        />

        <AppCheckbox
          v-model="hideContribution"
          :label="stepT('hideContribution')"
          class="mb-4 font-semibold"
        />

        <template v-if="!hideContribution">
          <AppSubHeading> {{ stepT('suggestedAmounts') }} * </AppSubHeading>
          <div class="mb-4 flex gap-4">
            <PeriodAmounts
              v-for="(period, periodI) in joinContent.periods"
              :key="period.name"
              v-model="joinContent.periods[periodI].presetAmounts"
              :period="period.name"
              :min-monthly-amount="joinContent.minMonthlyAmount"
              class="flex-1"
            />
          </div>

          <div class="mb-4 flex gap-4">
            <div class="flex-1">
              <AppLabel :label="stepT('minAmount')" />
              <div class="max-w-48">
                <AppInput
                  v-model="joinContent.minMonthlyAmount"
                  type="number"
                  :min="1"
                  :prefix="generalContent.currencySymbol"
                  :suffix="t('common.perMonth')"
                  required
                  class="block w-32"
                />
              </div>
            </div>
            <div class="flex-1">
              <AppSelect
                v-model="selectedDefaultAmount"
                :label="stepT('defaultAmount')"
                :items="defaultAmounts"
                required
              />
            </div>
          </div>
        </template>
        <AppCheckbox
          v-model="joinContent.showNoContribution"
          :label="stepT('showNoContribution')"
          class="mb-4 font-semibold"
        />
        <AppCheckbox
          v-model="joinContent.showAbsorbFee"
          :label="stepT('showAbsorbFee')"
          class="mb-4 font-semibold"
        />
        <AppCheckbox
          v-model="joinContent.showVatNumber"
          :label="stepT('showVatNumber')"
          class="mb-4 font-semibold"
        />
        <AppCheckbox
          v-model="joinContent.showGoogleApplePay"
          :label="stepT('showGoogleApplePay')"
          class="mb-4 font-semibold"
        />
        <AppInputHelp
          v-if="joinContent.showGoogleApplePay"
          class="mb-4 font-semibold"
          :message="stepT('googleApplePayNoticeText')"
        />
        <AppRichTextEditor
          v-model="noticeText"
          controls="inline"
          :label="stepT('noticeText')"
          :info-message="stepT('noticeTextHelp')"
          class="mb-4"
        />
      </AppApiForm>
    </template>
    <template #col2>
      <JoinFormStep1
        v-model="formData"
        :join-content="joinContent"
        :payment-content="paymentContent"
        preview
      />
    </template>
  </App2ColGrid>
</template>
<script lang="ts" setup>
import {
  type ContentJoinData,
  type ContentPaymentData,
  ContributionPeriod,
  PaymentMethod,
} from '@beabee/beabee-common';
import {
  App2ColGrid,
  AppCheckbox,
  AppInput,
  AppInputHelp,
  AppLabel,
  AppRichTextEditor,
  AppSelect,
  AppSubHeading,
} from '@beabee/vue';

import useVuelidate from '@vuelidate/core';
import { required } from '@vuelidate/validators';
import { computed, onBeforeMount, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import AppApiForm from '#components/forms/AppApiForm.vue';
import AppImageUpload from '#components/forms/AppImageUpload.vue';
import PeriodAmounts from '#components/pages/admin/membership-builder/PeriodAmounts.vue';
import JoinFormStep1 from '#components/pages/join/JoinFormStep1.vue';
import { generalContent } from '#store';
import type { JoinFormData } from '#type/join-form-data';
import { client } from '#utils/api';

const { n, t } = useI18n();
const stepT = (key: string) => t('membershipBuilder.steps.joinForm.' + key);

const joinContent = ref<ContentJoinData>();
const paymentContent = ref<ContentPaymentData>();
const noticeText = ref('');
const backgroundUrl = ref('');
const hideContribution = ref(false);

const formData = computed<JoinFormData>(() => ({
  email: '',
  amount: joinContent.value?.initialAmount || 5,
  period: joinContent.value?.initialPeriod || ContributionPeriod.Monthly,
  payFee: true,
  prorate: false,
  paymentMethod:
    joinContent.value?.paymentMethods[0] || PaymentMethod.StripeCard,
  noContribution: false,
}));

const selectedDefaultAmount = computed({
  get: () =>
    joinContent.value
      ? `${joinContent.value.initialPeriod}_${joinContent.value.initialAmount}`
      : '',
  set: (defaultAmount) => {
    if (joinContent.value) {
      const [periodName, amount] = defaultAmount.split('_');
      joinContent.value.initialPeriod = periodName as ContributionPeriod;
      joinContent.value.initialAmount = Number(amount);
    }
  },
});

const defaultAmounts = computed(() => {
  return joinContent.value
    ? joinContent.value.periods.flatMap((period) =>
        period.presetAmounts.map((amount) => ({
          id: `${period.name}_${amount}`,
          label: `${n(amount, 'currency')} ${
            period.name === ContributionPeriod.Monthly
              ? t('common.perMonth')
              : period.name === ContributionPeriod.Annually
                ? t('common.perYear')
                : t('common.perOneTime')
          }`,
        }))
      )
    : [];
});

const validation = useVuelidate(
  {
    backgroundUrl: { required },
  },
  { backgroundUrl }
);

async function handleUpdate() {
  if (!joinContent.value || !paymentContent.value) {
    return;
  }
  const [, , updatedGeneralContent] = await Promise.all([
    client.content.update('join', joinContent.value),
    client.content.update('payment', { noticeText: noticeText.value }),
    client.content.update('general', {
      backgroundUrl: backgroundUrl.value || '',
      hideContribution: hideContribution.value,
    }),
  ]);
  generalContent.value = updatedGeneralContent;
}

onBeforeMount(async () => {
  joinContent.value = await client.content.get('join');
  paymentContent.value = await client.content.get('payment');
  noticeText.value = paymentContent.value.noticeText || '';
  backgroundUrl.value = generalContent.value.backgroundUrl || '';
  hideContribution.value = generalContent.value.hideContribution;
});
</script>
