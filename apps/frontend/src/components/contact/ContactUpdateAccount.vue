<template>
  <AppApiForm
    :button-text="t('form.saveChanges')"
    :success-text="t('form.updated')"
    :error-text="{
      [LOGIN_CODES.LOGIN_FAILED]: t('form.errors.currentPassword.invalid'),
    }"
    @submit="handleSubmit"
  >
    <AppHeading>{{ t('accountPage.contactInformation') }}</AppHeading>

    <ContactBasicFields
      v-model:email="data.emailAddress"
      v-model:first-name="data.firstName"
      v-model:last-name="data.lastName"
      :optional-names="isAdmin"
    />

    <div v-if="needsCurrentPassword" class="mb-3">
      <AppInput
        v-model="data.currentPassword"
        type="password"
        name="currentPassword"
        autocomplete="current-password"
        required
        :label="t('form.currentPassword')"
      />
    </div>

    <div class="mb-3">
      <AppInput
        v-if="accountContent.showOrganisationName"
        v-model="data.organisation"
        :label="t('adminSettings.general.organisationName')"
      />
    </div>

    <div class="mb-3">
      <AppInput
        v-model="data.telephone"
        :label="t('form.phone')"
        :info-message="
          isAdmin ? t('accountPage.phoneInfoAdmin') : t('accountPage.phoneInfo')
        "
      />
    </div>

    <div class="mb-3">
      <AppInput
        v-if="joinContent.showVatNumber"
        v-model="data.vatNumber"
        :label="t('form.vatNumber')"
        :info-message="t('accountPage.vatNumberInfo')"
        disabled
      />
    </div>

    <template v-if="accountContent.showNewsletterOptIn && isAdmin">
      <AppHeading class="mt-6">
        {{ t('accountPage.newsletter.title') }}
      </AppHeading>

      <p class="mb-4">
        {{
          t('accountPage.newsletter.currentStatus.' + currentNewsletterStatus)
        }}
      </p>

      <AppNotification
        v-if="
          currentNewsletterStatus === NewsletterStatus.Cleaned ||
          currentNewsletterStatus === NewsletterStatus.Pending
        "
        variant="warning"
        :title="t('accountPage.newsletter.cantUpdate')"
      />
      <AppCheckbox
        v-else-if="currentNewsletterStatus === NewsletterStatus.Subscribed"
        v-model="data.newsletterToggle"
        :label="t('accountPage.newsletter.unsubscribe')"
      />
      <AppCheckbox
        v-else
        v-model="data.newsletterToggle"
        :label="t('accountPage.newsletter.subscribe')"
        class="mb-4"
      />
    </template>

    <AppHeading class="mt-6">
      {{ t('accountPage.deliveryAddress') }}
    </AppHeading>

    <template v-if="accountContent.showMailOptIn">
      <AppRadioGroup
        v-if="isAdmin"
        v-model="data.deliveryOptIn"
        name="deliveryOptIn"
        :label="t('accountPage.deliveryOptIn')"
        :options="[
          [true, t('common.yes')],
          [false, t('common.no')],
        ]"
        class="mb-4"
        inline
      />
      <ContactMailOptIn
        v-else
        v-model="data.deliveryOptIn"
        :content="accountContent"
      />
    </template>

    <AppAddress
      v-model:line1="data.addressLine1"
      v-model:line2="data.addressLine2"
      v-model:post-code="data.postCode"
      v-model:city-or-town="data.cityOrTown"
      v-model:country="data.country"
      :required="data.deliveryOptIn"
    />
  </AppApiForm>
</template>
<script lang="ts" setup>
import {
  GetContactWith,
  LOGIN_CODES,
  NewsletterStatus,
} from '@beabee/beabee-common';
import { UnauthorizedError } from '@beabee/client';
import { AppAddress, AppInput } from '@beabee/vue';
import { AppCheckbox, AppNotification, AppRadioGroup } from '@beabee/vue';
import { AppHeading } from '@beabee/vue';

import { computed, reactive, ref, toRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import AppApiForm from '#components/forms/AppApiForm.vue';
import { generalContent } from '#store';
import { client } from '#utils/api';

import ContactBasicFields from './ContactBasicFields.vue';
import ContactMailOptIn from './ContactMailOptIn.vue';

const props = defineProps<{
  id: string;
}>();

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const isAdmin = computed(() => props.id !== 'me');

const accountContent = await client.content.get('join/setup');
const joinContent = await client.content.get('join');

const currentNewsletterStatus = ref(NewsletterStatus.None);
const savedEmail = ref('');
// Only set on your own contact
const hasPassword = ref(false);

const data = reactive({
  emailAddress: '',
  firstName: '',
  lastName: '',
  telephone: '',
  newsletterToggle: false,
  deliveryOptIn: false,
  addressLine1: '',
  addressLine2: '' as string | undefined,
  cityOrTown: '',
  postCode: '',
  country: '',
  organisation: '',
  vatNumber: '',
  currentPassword: '',
});

const needsCurrentPassword = computed(
  () =>
    hasPassword.value &&
    !generalContent.value.oidcEnabled &&
    data.emailAddress.trim().toLowerCase() !== savedEmail.value
);

watch(
  toRef(props, 'id'),
  async (id) => {
    const contact = await client.contact.get(id, [
      GetContactWith.Profile,
      GetContactWith.Newsletter,
    ]);

    data.emailAddress = contact.email;
    savedEmail.value = contact.email;
    hasPassword.value = !!contact.hasPassword;
    data.currentPassword = '';
    data.firstName = contact.firstname;
    data.lastName = contact.lastname;
    data.telephone = contact.profile.telephone;
    data.newsletterToggle = false;
    data.deliveryOptIn = contact.profile.deliveryOptIn;
    data.organisation = contact.profile.organisation;
    data.vatNumber = contact.profile.vatNumber;

    currentNewsletterStatus.value = contact.newsletter.status;

    const address = contact.profile.deliveryAddress;
    data.addressLine1 = address?.line1 || '';
    data.addressLine2 = address?.line2 || '';
    data.cityOrTown = address?.city || '';
    data.postCode = address?.postcode || '';
    data.country = address?.country || '';

    // Back from the fresh login: finish the email change confirmed before it
    const changeEmail = route.query.changeEmail;
    if (typeof changeEmail === 'string') {
      router.replace({ query: { ...route.query, changeEmail: undefined } });
      await client.contact.update(id, { email: changeEmail });
      data.emailAddress = savedEmail.value = changeEmail.trim().toLowerCase();
    }
  },
  { immediate: true }
);

async function handleSubmit() {
  const newNewsletterStatus =
    data.newsletterToggle &&
    (currentNewsletterStatus.value === NewsletterStatus.Subscribed
      ? NewsletterStatus.Unsubscribed
      : NewsletterStatus.Subscribed);

  try {
    await updateContact(newNewsletterStatus);
  } catch (err) {
    if (
      err instanceof UnauthorizedError &&
      err.code === LOGIN_CODES.FRESH_LOGIN_REQUIRED
    ) {
      window.location.href = client.auth.getLoginUrl(
        `${route.path}?changeEmail=${encodeURIComponent(data.emailAddress)}`,
        undefined,
        'login'
      );
      return;
    }
    throw err;
  }

  savedEmail.value = data.emailAddress.trim().toLowerCase();
  data.currentPassword = '';

  if (newNewsletterStatus) {
    currentNewsletterStatus.value = newNewsletterStatus;
    data.newsletterToggle = false;
  }
}

async function updateContact(
  newNewsletterStatus: NewsletterStatus | false
): Promise<void> {
  await client.contact.update(props.id, {
    email: data.emailAddress,
    firstname: data.firstName,
    lastname: data.lastName,
    ...(needsCurrentPassword.value && {
      currentPassword: data.currentPassword,
    }),
    // Only update newsletter status if the checkbox was ticked
    ...(newNewsletterStatus && {
      newsletter: { status: newNewsletterStatus },
    }),
    profile: {
      telephone: data.telephone,
      // Only update opt in if it's visible
      ...(accountContent.showMailOptIn && {
        deliveryOptIn: data.deliveryOptIn,
      }),
      deliveryAddress: {
        line1: data.addressLine1,
        line2: data.addressLine2,
        city: data.cityOrTown,
        postcode: data.postCode,
        country: data.country,
      },
      organisation: data.organisation,
    },
  });
}
</script>
