// Exrtract to library

export interface SelectOptionAny {
  label: string;
  // Used for translation
  label_key?: string;
}

export interface SelectOptionBoolean extends SelectOptionAny {
  value: boolean;
}

export interface SelectOptionString extends SelectOptionAny {
  value: string;
}