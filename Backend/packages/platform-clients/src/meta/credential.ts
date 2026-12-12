// Token cùng app hiệu lực để ký `appsecret_proof`. Token và secret phải luôn đi cùng nhau: tách ra thì một chỗ nào đó
// sẽ ghép token của kết nối này với secret của app khác. Không bao giờ vào DTO, log hay payload job.
export interface MetaCredential {
  readonly token: string;
  readonly appId: string;
  readonly appSecret: string;
}
