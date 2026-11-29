// The signed-in phone's access token for one account service call, refused while secure storage is not open (runtime.ts).
export const signedInToken = async (auth: { token(): Promise<string> } | null | undefined) => {
  if (!auth) throw new Error('Secure storage unavailable');
  return auth.token();
};
